const settings = require("../lib/settings");
const identity = require("../lib/identity");

const reported = new Map();
const DEDUPE_WINDOW_MS = 2 * 60 * 1000;

function isUnavailableViewOnce(message) {
    if (!message?.key || message.message) return false;
    if (message.key.isViewOnce === true) return true;
    const stubParameters = Array.isArray(message.messageStubParameters) ? message.messageStubParameters : [];
    return stubParameters.some(value => typeof value === "string" && /view.?once|view_once_unavailable/i.test(value));
}

module.exports = {
    name: "antiviewonce",
    trigger: "messages.upsert",
    execute: async (sock, message) => {
        if (!settings.get("global").antiviewonce) return;
        if (!message?.key || message.key.fromMe || !isUnavailableViewOnce(message)) return;

        const messageId = message.key.id || "";
        const dedupeKey = messageId || [message.key.remoteJid || "", message.key.participant || "", message.messageTimestamp || ""].join(":");
        const now = Date.now();
        const previous = reported.get(dedupeKey);
        if (previous && now - previous < DEDUPE_WINDOW_MS) return;
        reported.set(dedupeKey, now);
        for (const [key, timestamp] of reported) if (now - timestamp > DEDUPE_WINDOW_MS) reported.delete(key);

        const ownerNumber = identity.getBotOwner();
        if (!ownerNumber) {
            console.warn("[ANTIVIEWONCE] Owner is not configured; cannot send unavailable-message notice.");
            return;
        }

        const ownerJid = ownerNumber + "@s.whatsapp.net";
        const chatJid = message.key.remoteJid || "Unknown chat";
        const senderJid = message.key.participant || chatJid;
        const chatType = chatJid.endsWith("@g.us") ? "Group" : "Private chat";
        const notice = [
            "*NEXORA — VIEW-ONCE MESSAGE UNAVAILABLE*",
            "",
            "A view-once message was detected, but WhatsApp did not provide its media to this linked device.",
            "",
            "Chat: " + chatType,
            "Chat ID: " + chatJid,
            "Sender ID: " + senderJid,
            "",
            "This is an upstream WhatsApp/Baileys limitation. The original media is not present in the event, so NEXORA cannot download or forward it.",
            "",
            "If you need the content, ask the sender to share it as a regular photo, video, or audio message."
        ].join("\n");

        try {
            await sock.sendMessage(ownerJid, { text: notice });
            console.log("[ANTIVIEWONCE] Reported unavailable view-once message:", messageId || "(no message id)");
        } catch (error) {
            console.error("[ANTIVIEWONCE] Owner notification failed:", error.stack || error.message);
        }
    }
};
