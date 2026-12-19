// Shared helpers for reading WhatsApp message content.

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

// WhatsApp timestamps are seconds (a number or a Long); returns milliseconds.
function timestampMs(msg) {
    const raw = msg?.messageTimestamp;
    const seconds = raw && typeof raw === "object" && typeof raw.toNumber === "function" ? raw.toNumber() : Number(raw);
    return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : Date.now();
}

// The contextInfo (mentions, quoted message) of whatever message type this is.
function getContextInfo(message) {
    const m = unwrap(message);
    if (!m) return null;
    for (const key of [
        "extendedTextMessage", "imageMessage", "videoMessage", "audioMessage",
        "documentMessage", "stickerMessage", "locationMessage", "contactMessage", "pollCreationMessage"
    ]) {
        if (m[key]?.contextInfo) return m[key].contextInfo;
    }
    return null;
}

function isPrivateChat(jid = "") {
    return jid.endsWith("@s.whatsapp.net") || jid.endsWith("@lid");
}

function formatWait(ms) {
    const minutes = Math.max(0, Math.floor(ms / 60000));
    const days = Math.floor(minutes / 1440);
    const hours = Math.floor((minutes % 1440) / 60);
    const mins = minutes % 60;
    if (days > 0) return hours ? `${days}d ${hours}h` : `${days}d`;
    if (hours > 0) return mins ? `${hours}h ${mins}m` : `${hours}h`;
    return `${Math.max(mins, 1)}m`;
}

module.exports = { describe, timestampMs, isPrivateChat, formatWait, getContextInfo };

