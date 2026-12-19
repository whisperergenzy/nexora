const settings = require("../../lib/settings");
const identity = require("../../lib/identity");
const api = require("../../lib/api");
const store = require("../../lib/assistant");
const { formatWait } = require("../../lib/chatText");
const { t } = require("../../lib/lang");

const MAX_ABOUT_LENGTH = 800;
const MAX_CHUNK = 3500;

function fill(template, values) {
    return Object.entries(values).reduce(
        (text, [key, value]) => text.replaceAll("{" + key + "}", String(value)),
        template
    );
}

function digestMessages(items) {
    const now = Date.now();
    const lines = items.map((item, index) => {
        const name = String(item.name || "").replace(/[*_~\u0060]/g, "").trim();
        const number = item.number ? "+" + item.number : "";
        return fill(t("owner.assistant_digest_item"), {
            index: index + 1,
            flag: item.urgent ? "🚨 " : "",
            name: name || number || "?",
            number: name && number ? number : "",
            wait: formatWait(now - item.last),
            count: item.count,
            summary: item.summary || ""
        }).replace(/ +\n/g, "\n");
    });

    // Split long digests so no single WhatsApp message gets too large.
    const chunks = [];
    let current = "";
    for (const line of lines) {
        if (current && current.length + line.length + 2 > MAX_CHUNK) {
            chunks.push(current);
            current = "";
        }
        current += (current ? "\n\n" : "") + line;
    }
    if (current) chunks.push(current);

    const header = fill(t("owner.assistant_digest_header"), { count: items.length });
    const footer = t("owner.assistant_digest_footer");
    return chunks.map((chunk, index) =>
        (index === 0 ? header + "\n\n" : "") + chunk + (index === chunks.length - 1 ? "\n\n" + footer : "")
    );
}

module.exports = {
    name: "assistant",
    description: "AI assistant that answers your private chats while you are away",
    category: "owner",
    permission: "owner",
    usage: ".assistant on/off/status/about/skip/unskip/digest",

    execute: async (sock, msg, args) => {
        const here = msg.key.remoteJid;

        // Digests contain what people wrote to you, so everything is sent to the
        // owner's own chat, never into the chat the command was typed in.
        const ownerNumber = identity.getBotOwner();
        const ownerJid = ownerNumber ? ownerNumber + "@s.whatsapp.net" : (here.endsWith("@g.us") ? null : here);
        if (!ownerJid) return;

        const respond = async (...texts) => {
            for (const text of texts.flat()) {
                await sock.sendMessage(ownerJid, { text });
            }
            if (here !== ownerJid) {
                await sock.sendMessage(here, { text: t("owner.assistant_sent_private") });
            }
        };

        const config = settings.get("global");
        const action = (args[0] || "").toLowerCase();
        const rest = args.slice(1);

        if (action === "on" && args.length === 1) {
            if (!api.keys.groq) return respond(t("owner.assistant_no_key"));
            settings.set("global", "assistant_enabled", true);
            return respond(
                t("owner.assistant_enabled") +
                (config.greet_enabled ? "\n" + t("owner.assistant_greet_paused") : "")
            );
        }

        if (action === "off" && args.length === 1) {
            settings.set("global", "assistant_enabled", false);
            const items = store.digest({ commit: true });
            return respond(t("owner.assistant_disabled"), items.length ? digestMessages(items) : []);
        }

        if (action === "digest" && args.length === 1) {
            const items = store.digest({ commit: true });
            return respond(items.length ? digestMessages(items) : t("owner.assistant_digest_none"));
        }

        if (action === "status" && args.length === 1) {
            const skipped = Array.isArray(config.assistant_skip) ? config.assistant_skip : [];
            return respond(fill(t("owner.assistant_status"), {
                state: config.assistant_enabled ? t("owner.assistant_state_on") : t("owner.assistant_state_off"),
                pending: store.digest().length,
                skip: skipped.length,
                about: config.assistant_about || t("owner.assistant_about_none")
            }));
        }

        if (action === "about") {
            // The handler splits arguments on whitespace, which would flatten
            // line breaks, so take the notes from the raw text instead.
            const raw = msg.message?.conversation || msg.message?.extendedTextMessage?.text || "";
            const prefix = config.prefix || ".";
            let text = raw.trim();
            if (text.startsWith(prefix)) text = text.slice(prefix.length).trimStart();
            text = text.replace(/^\S+\s+about\b[=\s]*/i, "").trim() || rest.join(" ");

            if (!text) {
                return respond(config.assistant_about
                    ? fill(t("owner.assistant_about_current"), { about: config.assistant_about })
                    : t("owner.assistant_about_none"));
            }
            if (text.toLowerCase() === "clear") {
                settings.set("global", "assistant_about", "");
                return respond(t("owner.assistant_about_cleared"));
            }
            if (text.length > MAX_ABOUT_LENGTH) {
                return respond(fill(t("owner.assistant_about_too_long"), { max: MAX_ABOUT_LENGTH }));
            }
            settings.set("global", "assistant_about", text);
            return respond(t("owner.assistant_about_saved"));
        }

        if (action === "skip" || action === "unskip") {
            const skipped = Array.isArray(config.assistant_skip) ? config.assistant_skip : [];

            if (action === "skip" && !rest.length) {
                return respond(skipped.length
                    ? fill(t("owner.assistant_skip_list"), { list: skipped.map(number => "+" + number).join("\n") })
                    : t("owner.assistant_skip_none"));
            }

            const number = rest.join("").replace(/\D/g, "");
            if (!/^\d{5,20}$/.test(number) || !/^\+?[\d\s-]+$/.test(rest.join(" "))) {
                return respond(t("owner.assistant_skip_invalid"));
            }

            const next = action === "skip"
                ? [...new Set([...skipped, number])]
                : skipped.filter(item => item !== number);
            settings.set("global", "assistant_skip", next);
            const template = action === "skip"
                ? t("owner.assistant_skip_added")
                : t("owner.assistant_skip_removed");
            return respond(fill(template, { number: "+" + number }));
        }

        return respond(t("owner.assistant_usage"));
    }
};
