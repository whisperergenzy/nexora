const settings = require("../../lib/settings");
const identity = require("../../lib/identity");
const catchup = require("../../lib/catchup");
const catchupAi = require("../../lib/catchup-ai");
const config = require("../../config");
const { parseDuration, formatWait } = require("../../lib/unreplied");
const { t } = require("../../lib/lang");

const DEFAULT_SPAN_MS = 3 * 60 * 60 * 1000;
const MAX_SPAN_MS = 24 * 60 * 60 * 1000;
const MAX_FOR_YOU = 10;
const MAX_CHUNK = 3500;

function fill(template, values) {
    return Object.entries(values).reduce(
        (text, [key, value]) => text.replaceAll("{" + key + "}", String(value)),
        template
    );
}

// Keeps WhatsApp formatting characters in other people's text from breaking ours.
const plain = text => String(text ?? "").replace(/[*_~\u0060]/g, "").replace(/\s+/g, " ").trim();

function clock(ms) {
    try {
        return new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: config.TIMEZONE })
            .format(new Date(ms));
    } catch {
        return new Date(ms).toISOString().slice(11, 16);
    }
}

function bullets(items) {
    return items.map(item => "• " + plain(item)).join("\n");
}

function split(text) {
    const chunks = [];
    let current = "";
    for (const block of text.split("\n\n")) {
        if (current && current.length + block.length + 2 > MAX_CHUNK) {
            chunks.push(current);
            current = "";
        }
        current += (current ? "\n\n" : "") + block;
    }
    if (current) chunks.push(current);
    return chunks;
}

async function groupName(sock, jid) {
    try {
        const meta = await sock.groupMetadata(jid);
        if (meta?.subject) {
            catchup.setName(jid, meta.subject);
            return meta.subject;
        }
    } catch {}
    return catchup.name(jid);
}

async function buildSummary(sock, jid, spanMs) {
    const since = Date.now() - spanMs;
    const messages = catchup.messages(jid, { since });
    const name = await groupName(sock, jid);

    const header = fill(t("owner.catchup_header"), {
        group: plain(name) || "?",
        span: formatWait(spanMs),
        count: messages.length
    });

    if (!messages.length) return [header + "\n\n" + t("owner.catchup_nothing")];

    const parts = [header];

    // Messages that mention or reply to the owner are always listed, even without AI.
    const forYou = messages.filter(message => message.forMe);

    const ai = await catchupAi.summarize({ groupName: name, messages, timeZone: config.TIMEZONE });

    if (ai) {
        if (ai.summary) parts.push(plain(ai.summary));
        if (ai.topics.length) parts.push(t("owner.catchup_topics") + "\n" + bullets(ai.topics));
        if (ai.decisions.length) parts.push(t("owner.catchup_decisions") + "\n" + bullets(ai.decisions));
        if (ai.open.length) parts.push(t("owner.catchup_open") + "\n" + bullets(ai.open));
    } else {
        const overview = catchupAi.basicOverview(messages);
        parts.push(t("owner.catchup_fallback"));
        if (overview.top.length) {
            parts.push(
                t("owner.catchup_most_active") + "\n" +
                overview.top.map(person =>
                    fill(t("owner.catchup_active_item"), { name: plain(person.name) || "?", count: person.count })
                ).join("\n")
            );
        }
    }

    if (forYou.length) {
        const shown = forYou.slice(-MAX_FOR_YOU);
        parts.push(
            t("owner.catchup_for_you") + "\n" +
            shown.map(message => fill(t("owner.catchup_for_you_item"), {
                time: clock(message.at),
                name: plain(message.name) || (message.from ? "+" + message.from : "?"),
                text: plain(message.text).slice(0, 140)
            })).join("\n")
        );
    }

    return split(parts.join("\n\n"));
}

module.exports = {
    name: "catchup",
    description: "AI summary of what you missed in a group",
    category: "owner",
    permission: "owner",
    usage: ".catchup on/off/clear | [3h] | list | <n> [3h]",

    execute: async (sock, msg, args) => {
        const here = msg.key.remoteJid;
        const inGroup = here.endsWith("@g.us");

        // Summaries contain what people wrote, so they only go to the owner's own chat.
        const ownerNumber = identity.getBotOwner();
        const ownerJid = ownerNumber ? ownerNumber + "@s.whatsapp.net" : (inGroup ? null : here);

        const say = text => sock.sendMessage(here, { text });

        const sendPrivate = async chunks => {
            if (!ownerJid) return;
            for (const chunk of [].concat(chunks)) await sock.sendMessage(ownerJid, { text: chunk });
            if (here !== ownerJid) await sock.sendMessage(here, { text: t("owner.catchup_sent_private") });
        };

        const action = (args[0] || "").toLowerCase();

        if (["on", "off", "clear"].includes(action) && args.length === 1) {
            if (!inGroup) return sendPrivate(t("owner.catchup_group_only"));

            if (action === "on") {
                settings.set(here, "catchup", true);
                catchup.track(here, await groupName(sock, here));
                await say(t("owner.catchup_enabled"));
                return say(t("owner.catchup_notice"));
            }

            const count = catchup.clear(here);
            if (action === "off") {
                settings.set(here, "catchup", false);
                return sendPrivate(fill(t("owner.catchup_disabled"), { count }));
            }
            return sendPrivate(fill(t("owner.catchup_cleared"), { count }));
        }

        if (action === "list" && args.length === 1) {
            const groups = catchup.list();
            if (!groups.length) return sendPrivate(t("owner.catchup_list_none"));
            const lines = groups.map((group, index) => fill(t("owner.catchup_list_item"), {
                index: index + 1,
                name: plain(group.name) || group.jid.split("@")[0],
                count: group.count
            }));
            return sendPrivate(fill(t("owner.catchup_list_header"), { count: groups.length }) + "\n\n" + lines.join("\n\n"));
        }

        // .catchup [duration]  or  .catchup <n> [duration]
        const rest = args.slice();
        let target = inGroup ? here : null;

        if (rest.length && /^\d{1,3}$/.test(rest[0])) {
            const group = catchup.list()[Number(rest.shift()) - 1];
            if (!group) return sendPrivate(t("owner.catchup_invalid_group"));
            target = group.jid;
        }

        let span = DEFAULT_SPAN_MS;
        if (rest.length) {
            span = rest.length === 1 ? parseDuration(rest[0]) : null;
            if (span === null) return sendPrivate(t("owner.catchup_usage"));
            span = Math.min(span, MAX_SPAN_MS);
        }

        if (!target) return sendPrivate(t("owner.catchup_usage"));
        if (!settings.get(target).catchup) return sendPrivate(t("owner.catchup_not_enabled"));

        return sendPrivate(await buildSummary(sock, target, span));
    }
};
