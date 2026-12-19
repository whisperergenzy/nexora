const settings = require("../lib/settings");
const identity = require("../lib/identity");
const store = require("../lib/assistant");
const assistantAi = require("../lib/assistant-ai");
const { t } = require("../lib/lang");
const { describe, timestampMs, isPrivateChat } = require("../lib/chatText");

// Messages older than this are backlog from a reconnect, never answered.
const MAX_AGE_MS = 10 * 60 * 1000;

// A burst of messages ("hi", "are you there?", "I need help") gets one reply.
const timing = { debounceMs: 4000 };

const chats = new Map();
const inflight = new Set();

function ownerLabel(sock, ownerNumber) {
    return sock.user?.name || (ownerNumber ? "+" + ownerNumber : "the owner");
}

function fill(template, values) {
    return Object.entries(values).reduce(
        (text, [key, value]) => text.replaceAll("{" + key + "}", String(value)),
        template
    );
}

async function run(entry) {
    const { sock, ids, jid } = entry;

    const engaged = () => store.isEngaged(settings.get("global"), ids, settings.get(jid));
    if (!engaged() || store.isHandedOff(ids)) return;

    const chat = store.get(ids);
    if (!chat || chat.status === "done") return;

    const ownerNumber = identity.getBotOwner();
    const ownerName = ownerLabel(sock, ownerNumber);

    const result = await assistantAi.respond({
        ownerName,
        about: settings.get("global").assistant_about || "",
        contactName: chat.name,
        messages: chat.messages,
        repliesLeft: store.MAX_REPLIES - chat.replies
    });
    if (!result) return;

    // The owner may have replied, or turned the assistant off, while the AI was thinking.
    if (!engaged() || store.isHandedOff(ids)) return;

    // Every message is marked as coming from an AI; the first one says so in words.
    const text = chat.replies === 0
        ? t("owner.assistant_disclosure").replaceAll("{owner}", ownerName) + "\n\n" + result.reply
        : "🤖 " + result.reply;
    await sock.sendMessage(jid, { text });

    const { becameUrgent, chat: updated } = store.appendAssistant(ids, {
        text: result.reply,
        done: result.done,
        urgent: result.urgent,
        summary: result.summary
    });

    if (becameUrgent && ownerNumber) {
        try {
            await sock.sendMessage(ownerNumber + "@s.whatsapp.net", {
                text: fill(t("owner.assistant_urgent"), {
                    name: String(updated.name || "").replace(/[*_~\u0060]/g, "").trim() || "?",
                    number: updated.number ? "+" + updated.number : "",
                    summary: updated.summary || result.summary || ""
                }).replace(/ +\n/g, "\n")
            });
        } catch (error) {
            console.error("[ASSISTANT] Urgent alert failed:", error.message || error);
        }
    }
}

function schedule(key) {
    const entry = chats.get(key);
    if (!entry) return;
    clearTimeout(entry.timer);
    entry.timer = setTimeout(() => {
        entry.timer = null;
        start(key);
    }, timing.debounceMs);
}

function start(key) {
    const entry = chats.get(key);
    if (!entry || entry.running) return;

    entry.running = true;
    entry.dirty = false;

    const job = run(entry)
        .catch(error => console.error("[ASSISTANT] Failed:", error.stack || error.message))
        .finally(() => {
            entry.running = false;
            inflight.delete(job);
            // New messages arrived while the reply was being written.
            if (entry.dirty) schedule(key);
            else chats.delete(key);
        });
    inflight.add(job);
}

// Runs everything that is waiting right now (used by tests).
async function flush() {
    for (;;) {
        let busy = false;
        for (const [key, entry] of chats) {
            if (entry.timer) {
                clearTimeout(entry.timer);
                entry.timer = null;
                start(key);
                busy = true;
            }
        }
        if (inflight.size) {
            await Promise.allSettled([...inflight]);
            busy = true;
        }
        if (!busy) break;
    }
}

module.exports = {
    name: "assistant",
    trigger: "messages.upsert",
    timing,
    flush,

    execute: async (sock, msg) => {
        if (!msg?.key || !msg.message) return;

        const config = settings.get("global");
        if (!config.assistant_enabled) return;

        const jid = msg.key.remoteJid;
        if (!isPrivateChat(jid)) return;

        const text = describe(msg.message);
        if (text === null) return;

        // The same person can appear as a phone JID or a LID: track both.
        const ids = [jid, msg.key.remoteJidAlt]
            .filter(Boolean)
            .map(identity.normalize)
            .filter(Boolean);
        if (!ids.length) return;

        // Never answer the owner's own chat.
        const owner = identity.getBotOwner();
        const self = [sock.user?.id, sock.user?.lid].filter(Boolean).map(identity.normalize);
        if (ids.some(id => id === owner || self.includes(id))) return;

        const at = timestampMs(msg);

        if (msg.key.fromMe) {
            // The owner is handling this chat themselves: the assistant steps back.
            // Commands typed by the owner are not replies.
            const prefix = config.prefix || ".";
            if (text.trim().startsWith(prefix)) return;
            store.handoff(ids, at);
            return;
        }

        if (!store.isEngaged(config, ids, settings.get(jid))) return;
        if (Date.now() - at > MAX_AGE_MS) return;
        if (store.isHandedOff(ids)) return;

        const phoneJid = [jid, msg.key.remoteJidAlt].find(value => value?.endsWith("@s.whatsapp.net"));
        const chat = store.appendIncoming(ids, {
            text,
            at,
            name: msg.pushName || "",
            jid,
            number: phoneJid ? identity.normalize(phoneJid) : ""
        });

        // Messages from a finished conversation are kept for the digest but not answered.
        if (chat.status === "done") return;

        let entry = chats.get(chat.key);
        if (!entry) {
            entry = { timer: null, running: false, dirty: false };
            chats.set(chat.key, entry);
        }
        Object.assign(entry, { sock, ids, jid });
        entry.dirty = true;

        if (!entry.running) schedule(chat.key);
    }
};
