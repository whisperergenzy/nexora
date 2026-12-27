const messageCache = require("../lib/messageCache");
const settings = require("../lib/settings");
const { t } = require("../lib/lang");
const identity = require("../lib/identity");

const mediaKeys = [
    "imageMessage",
    "videoMessage",
    "audioMessage",
    "documentMessage",
    "stickerMessage"
];

function hasMediaContent(message, depth = 0) {
    if (!message || typeof message !== "object" || depth > 5) return false;

    if (mediaKeys.some((key) => message[key])) return true;

    const wrappers = [
        "message",
        "ephemeralMessage",
        "viewOnceMessage",
        "viewOnceMessageV2",
        "viewOnceMessageV2Extension",
        "editedMessage"
    ];

    return wrappers.some((key => {
        const value = message[key];
        if (!value || typeof value !== "object") return false;
        return hasMediaContent(value.message || value, depth + 1);
    }));
}

module.exports = {
    name: "antidelete",
    trigger: "messages.upsert",

    execute: async (sock, msg) => {
        if (!msg.message) return;

        const protocol = msg.message.protocolMessage;

        if (!protocol) return;

        // Only handle deleted messages
        if (protocol.type !== 0) return;

        const deletedId = protocol.key?.id;

        if (!deletedId) return;

        const original = messageCache.get(deletedId);

        if (!original) return;

        const jid = original.key.remoteJid;

        const globalSettings = settings.get("global");

        if (!globalSettings?.antidelete) return;

        const sender =
            original.key.participant ||
            original.key.remoteJid;

        const displaySender = sender.replace(/@lid$/i, "");

        const text =
            original.message?.conversation ||
            original.message?.extendedTextMessage?.text ||
            t("event.media_message");

        const ownerNumber = identity.getBotOwner();

        if (!ownerNumber) return;

        const owner = ownerNumber + "@s.whatsapp.net";

        let groupName = null;

        if (jid.endsWith("@g.us")) {
            try {
                const metadata = await sock.groupMetadata(jid);
                groupName = metadata.subject;
            } catch {}
        }

        const notification = [
            t(owner, "antidelete_recovered"),
            "",
            `${t(owner, "antidelete_user")}`,
            `@${displaySender}`,
            "",
            groupName
                ? `${t(owner, "antidelete_group")}\n${groupName}`
                : `${t(owner, "antidelete_chat")}\n${jid.replace(/@lid$/i, "")}`,
            "",
            `${t(owner, "antidelete_message")}`,
            text
        ].join("\n");

        await sock.sendMessage(owner, {
            text: notification,
            mentions: [sender]
        });

        // Forward the cached original media message, preserving its payload and caption.
        if (hasMediaContent(original.message)) {
            try {
                await sock.sendMessage(owner, { forward: original });
            } catch (error) {
                console.error("[ANTIDELETE] Media forwarding failed:", error.message || error);
            }
        }
    }
};
