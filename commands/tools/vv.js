const { downloadMediaMessage } = require("@whiskeysockets/baileys");
const { t } = require("../../lib/lang");
const messageCache = require("../../lib/messageCache");

function unwrapMessage(content) {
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

function findMediaMessage(message) {
    if (!message?.message) return null;
    const content = unwrapMessage(message.message);
    const image = content?.imageMessage;
    const video = content?.videoMessage;
    if (!image && !video) return null;
    return { content, image, video };
}

module.exports = {
    name: "vv",
    description: "Retrieve view once media",
    category: "tools",

    execute: async (sock, msg) => {
        const jid = msg.key.remoteJid;
        const contextInfo = msg.message?.extendedTextMessage?.contextInfo;
        const stanzaId = contextInfo?.stanzaId;
        const quoted = contextInfo?.quotedMessage;

        if (!stanzaId || !quoted) {
            return sock.sendMessage(jid, { text: t("tools.vv_reply") });
        }

        // The quotedMessage embedded in a reply is often a reduced preview.
        // NEXORA stores the original incoming WAMessage by ID in the runtime cache.
        // Prefer that complete message so Baileys receives mediaKey/directPath.
        let sourceMessage = null;
        try { sourceMessage = messageCache.get(stanzaId); }
        catch (error) {
            console.error("[VV] Could not read cached source message:", error.message);
        }

        let mediaInfo = findMediaMessage(sourceMessage);
        if (!mediaInfo) {
            // Fallback to the quoted payload only when it contains usable media.
            const fallbackContent = unwrapMessage(quoted);
            const fallbackImage = fallbackContent?.imageMessage;
            const fallbackVideo = fallbackContent?.videoMessage;
            const fallbackMedia = fallbackImage || fallbackVideo;
            if (fallbackMedia?.directPath && fallbackMedia?.mediaKey) {
                sourceMessage = {
                    key: {
                        remoteJid: jid,
                        id: stanzaId,
                        participant: contextInfo.participant,
                        fromMe: false
                    },
                    message: quoted
                };
                mediaInfo = { content: fallbackContent, image: fallbackImage, video: fallbackVideo };
            }
        }

        if (!mediaInfo) {
            return sock.sendMessage(jid, {
                text: "I could not find the original media data for that message. The reply preview does not contain the encrypted media download information. Please try replying to the original view-once message again, or send it again if it is no longer available."
            });
        }

        const media = mediaInfo.image || mediaInfo.video;
        if (!media?.directPath || !media?.mediaKey) {
            return sock.sendMessage(jid, {
                text: "WhatsApp did not provide the original media download information to NEXORA, so this message cannot be retrieved from the available data."
            });
        }

        try {
            // Pass the complete original WAMessage (not a synthetic quoted key).
            const buffer = await downloadMediaMessage(sourceMessage, "buffer", {});
            if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
                throw new Error("Downloaded view-once media was empty.");
            }

            if (mediaInfo.image) {
                return await sock.sendMessage(jid, {
                    image: buffer,
                    caption: mediaInfo.image.caption || ""
                });
            }

            return await sock.sendMessage(jid, {
                video: buffer,
                caption: mediaInfo.video.caption || "",
                mimetype: mediaInfo.video.mimetype || "video/mp4"
            });
        } catch (error) {
            console.error("[VV] View-once media retrieval failed:", error.stack || error.message);
            return sock.sendMessage(jid, { text: t("tools.vv_failed") });
        }
    }
};