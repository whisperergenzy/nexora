const {
    downloadMediaMessage
} = require("@whiskeysockets/baileys");

const { t } = require("../../lib/lang");
const messageCache = require("../../lib/messageCache");

function unwrapMessage(message) {
    let current = message;
    for (let i = 0; i < 8 && current; i++) {
        if (current.ephemeralMessage?.message) {
            current = current.ephemeralMessage.message;
            continue;
        }
        if (current.viewOnceMessageV2?.message) {
            current = current.viewOnceMessageV2.message;
            continue;
        }
        if (current.viewOnceMessage?.message) {
            current = current.viewOnceMessage.message;
            continue;
        }
        if (current.viewOnceMessageV2Extension?.message) {
            current = current.viewOnceMessageV2Extension.message;
            continue;
        }
        break;
    }
    return current;
}

module.exports = {
    name: "vv",
    description: "Retrieve view once media",
    category: "tools",

    execute: async (sock, msg) => {
        const jid = msg.key.remoteJid;
        const contextInfo = msg.message?.extendedTextMessage?.contextInfo;
        const quoted = contextInfo?.quotedMessage;

        if (!quoted) {
            return sock.sendMessage(jid, { text: t("tools.vv_reply") });
        }

        // A quoted preview may omit the encrypted media fields. Prefer the
        // original WAMessage cached when it arrived, using stanzaId to locate it.
        const cachedOriginal = contextInfo.stanzaId
            ? messageCache.get(contextInfo.stanzaId)
            : null;

        const originalMessage = cachedOriginal || {
            key: {
                remoteJid: jid,
                id: contextInfo.stanzaId,
                participant: contextInfo.participant
            },
            message: quoted
        };

        const media = unwrapMessage(originalMessage.message);
        const imageMessage = media?.imageMessage;
        const videoMessage = media?.videoMessage;

        if (!imageMessage && !videoMessage) {
            return sock.sendMessage(jid, { text: t("tools.vv_unsupported") });
        }

        try {
            const buffer = await downloadMediaMessage(
                originalMessage,
                "buffer",
                {},
                sock
            );

            if (imageMessage) {
                await sock.sendMessage(jid, {
                    image: buffer,
                    caption: imageMessage.caption || ""
                });
            } else {
                await sock.sendMessage(jid, {
                    video: buffer,
                    caption: videoMessage.caption || ""
                });
            }
        } catch (err) {
            console.log("[VV] View-once media retrieval failed:", err);
            await sock.sendMessage(jid, { text: t("tools.vv_failed") });
        }
    }
};
