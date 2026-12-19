const settings = require("../lib/settings");
const identity = require("../lib/identity");
const greet = require("../lib/greet");
const assistant = require("../lib/assistant");

// A message older than this is backlog (offline catch-up / history sync),
// so it is recorded as seen but never greeted.
const MAX_AGE_SECONDS = 10 * 60;
const NOT_A_CHAT_START = new Set(["protocolMessage", "reactionMessage"]);

function isPrivateChat(jid = "") {
    return jid.endsWith("@s.whatsapp.net") || jid.endsWith("@lid");
}

module.exports = {
    name: "greet",
    trigger: "messages.upsert",

    execute: async (sock, msg) => {
        if (!msg?.key || !msg.message) return;
        if (!isPrivateChat(msg.key.remoteJid)) return;

        // Ignore system/reaction messages, they do not start a conversation.
        const contentKeys = Object.keys(msg.message).filter(
            key => key !== "messageContextInfo" && key !== "senderKeyDistributionMessage"
        );
        if (!contentKeys.length || contentKeys.every(key => NOT_A_CHAT_START.has(key))) return;

        // The same person can appear as a phone JID or a LID, track both.
        const ids = [msg.key.remoteJid, msg.key.remoteJidAlt]
            .filter(Boolean)
            .map(identity.normalize)
            .filter(Boolean);
        if (!ids.length) return;

        // Never greet the owner or the bot's own number (self chat).
        const owner = identity.getBotOwner();
        const self = [sock.user?.id, sock.user?.lid].filter(Boolean).map(identity.normalize);
        if (ids.some(id => id === owner || self.includes(id))) return;

        // Always record the chat, even when greetings are off or when the owner
        // wrote first, so only genuinely new contacts are greeted later.
        // This happens before any await so two quick messages cannot both greet.
        const known = greet.has(ids);
        greet.add(ids);
        if (known || msg.key.fromMe) return;

        const config = settings.get("global");
        if (!config.greet_enabled || !config.greet_message) return;

        // The AI assistant already answers this chat, a greeting would double-reply.
        if (assistant.isEngaged(config, ids, settings.get(msg.key.remoteJid))) return;

        const timestamp = Number(msg.messageTimestamp);
        if (timestamp && Date.now() / 1000 - timestamp > MAX_AGE_SECONDS) return;

        const text = config.greet_message.replaceAll("{name}", msg.pushName || "there");
        await sock.sendMessage(msg.key.remoteJid, { text });
    }
};
