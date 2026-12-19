const settings = require("../lib/settings");
const identity = require("../lib/identity");
const unreplied = require("../lib/unreplied");

function isPrivateChat(jid = "") {
    return jid.endsWith("@s.whatsapp.net") || jid.endsWith("@lid");
}

function unwrap(message, depth = 0) {
    if (!message || depth > 5) return message;
    const inner =
        message.ephemeralMessage?.message ||
        message.viewOnceMessage?.message ||
        message.viewOnceMessageV2?.message ||
        message.viewOnceMessageV2Extension?.message ||
        message.documentWithCaptionMessage?.message;
    return inner ? unwrap(inner, depth + 1) : message;
}

// Plain text for text messages, a language-neutral emoji label for media.
// Returns null for things that are not real chat messages (reactions,
// protocol messages such as edits and deletions, key distribution...).
function describe(message) {
    const m = unwrap(message);
    if (!m) return null;
    if (m.conversation) return m.conversation;
    if (m.extendedTextMessage?.text) return m.extendedTextMessage.text;
    if (m.imageMessage) return ("📷 " + (m.imageMessage.caption || "")).trim();
    if (m.videoMessage) return ("🎬 " + (m.videoMessage.caption || "")).trim();
    if (m.audioMessage) return m.audioMessage.ptt ? "🎤" : "🎵";
    if (m.stickerMessage) return "🎭";
    if (m.documentMessage) return ("📄 " + (m.documentMessage.fileName || m.documentMessage.caption || "")).trim();
    if (m.locationMessage || m.liveLocationMessage) return "📍";
    if (m.contactMessage || m.contactsArrayMessage) return "👤";
    if (m.pollCreationMessage || m.pollCreationMessageV2 || m.pollCreationMessageV3) return "📊";
    return null;
}

function timestampMs(msg) {
    const raw = msg.messageTimestamp;
    const seconds = raw && typeof raw === "object" && typeof raw.toNumber === "function" ? raw.toNumber() : Number(raw);
    return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : Date.now();
}

module.exports = {
    name: "unreplied",
    trigger: "messages.upsert",

    execute: async (sock, msg) => {
        if (!msg?.key || !msg.message) return;

        const remoteJid = msg.key.remoteJid;
        if (!isPrivateChat(remoteJid)) return;

        const text = describe(msg.message);
        if (text === null) return;

        // The same person can appear as a phone JID or a LID: track both.
        const ids = [remoteJid, msg.key.remoteJidAlt]
            .filter(Boolean)
            .map(identity.normalize)
            .filter(Boolean);
        if (!ids.length) return;

        // Never track the owner's own "message yourself" chat.
        const owner = identity.getBotOwner();
        const self = [sock.user?.id, sock.user?.lid].filter(Boolean).map(identity.normalize);
        if (ids.some(id => id === owner || self.includes(id))) return;

        const at = timestampMs(msg);

        if (msg.key.fromMe) {
            // Commands typed by the owner (such as .unreplied itself) are not replies.
            const prefix = settings.get("global").prefix || ".";
            if (text.trim().startsWith(prefix)) return;
            unreplied.recordReply(ids, { at, jid: remoteJid });
            return;
        }

        const phoneJid = [remoteJid, msg.key.remoteJidAlt].find(jid => jid?.endsWith("@s.whatsapp.net"));
        unreplied.recordIncoming(ids, {
            at,
            text,
            name: msg.pushName || "",
            jid: remoteJid,
            number: phoneJid ? identity.normalize(phoneJid) : ""
        });
    }
};
