const {
    downloadMediaMessage
} = require("@whiskeysockets/baileys");

const { t } = require("../../lib/lang");

// Baileys can wrap quoted content in one or more transport containers.
// Unwrap those containers while leaving the actual image/video message intact.
function unwrapQuotedMessage(content) {
    let current = content;
    const wrappers = [
        "ephemeralMessage",
        "viewOnceMessageV2",
        "viewOnceMessageV2Extension",
        "viewOnceMessage",
        "documentWithCaptionMessage",
        "deviceSentMessage"
    ];

    for (let depth = 0; depth < 8 && current; depth++) {
        let next = null;
        for (const wrapper of wrappers) {
            const wrapped = current[wrapper]?.message;
            if (wrapped && typeof wrapped === "object") {
                next = wrapped;
                break;
            }
        }
        if (!next) break;
        current = next;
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
            return sock.sendMessage(jid, {
                text: t("tools.vv_reply")
            });
        }

        const media = unwrapQuotedMessage(quoted);
        const image = media?.imageMessage;
        const video = media?.videoMessage;

        if (!image && !video) {
            return sock.sendMessage(jid, {
                text: t("tools.vv_unsupported")
            });
        }

        // Include the quoted message key where available. Baileys uses it for
        // media re-download/re-upload flows; the quoted payload itself remains
        // the source of the encrypted media reference.
        const quotedMessage = {
            key: {
                remoteJid: jid,
                id: contextInfo?.stanzaId,
                participant: contextInfo?.participant,
                fromMe: false
            },
            message: media
        };

        try {
            const buffer = await downloadMediaMessage(
                quotedMessage,
                "buffer",
                {}
            );

            if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
                throw new Error("Downloaded view-once media was empty.");
            }

            if (image) {
                return await sock.sendMessage(jid, {
                    image: buffer,
                    caption: image.caption || ""
                });
            }

            return await sock.sendMessage(jid, {
                video: buffer,
                caption: video.caption || "",
                mimetype: video.mimetype || "video/mp4"
            });
        } catch (error) {
            console.error("[VV] View-once media retrieval failed:", error.stack || error.message);
            return sock.sendMessage(jid, {
                text: t("tools.vv_failed")
            });
        }
    }
};
