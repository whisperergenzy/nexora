const {
    downloadMediaMessage
} = require("@whiskeysockets/baileys");

const { t } = require("../../lib/lang");
const messageCache = require("../../lib/messageCache");
const settings = require("../../lib/settings");
const viewonce = require("../../lib/viewonce");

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

const hasBytes = value => Boolean(value) && (value.length > 0 || Object.keys(value).length > 0);

// WhatsApp answers 404/410 (or "not found") once view-once media has been opened or has expired.
const isGone = error => /\b(404|410)\b|not found|gone|expired|no longer/i.test(String(error?.message || error));

async function sendMedia(sock, jid, type, content, caption) {
    return sock.sendMessage(jid, { [type]: content, caption: caption || "" });
}

module.exports = {
    name: "vv",
    description: "Reply to a view-once photo or video to get it back (.vv on keeps copies for 24h)",
    category: "tools",
    usage: ".vv (reply to a view-once) | .vv on/off/status",

    execute: async (sock, msg, args = []) => {
        const jid = msg.key.remoteJid;

        const sub = String(args[0] || "").toLowerCase();
        if (["on", "off", "status"].includes(sub)) {
            if (sub === "on") {
                settings.set("global", "viewonce_save", true);
                return sock.sendMessage(jid, { text: t("tools.vv_enabled") });
            }
            if (sub === "off") {
                settings.set("global", "viewonce_save", false);
                const removed = viewonce.clear();
                return sock.sendMessage(jid, { text: t("tools.vv_disabled").replaceAll("{count}", String(removed)) });
            }
            const state = settings.get("global").viewonce_save ? t("tools.vv_state_on") : t("tools.vv_state_off");
            return sock.sendMessage(jid, {
                text: t("tools.vv_status")
                    .replaceAll("{state}", state)
                    .replaceAll("{count}", String(viewonce.count()))
            });
        }

        const contextInfo = msg.message?.extendedTextMessage?.contextInfo;
        const quoted = contextInfo?.quotedMessage;

        if (!quoted) {
            return sock.sendMessage(jid, { text: t("tools.vv_reply") });
        }

        // 1. A copy saved when the media arrived (.vv on) is the only one that
        // still works after the media has been opened.
        const saved = contextInfo.stanzaId ? viewonce.get(contextInfo.stanzaId) : null;
        if (saved) {
            return sendMedia(sock, jid, saved.type, saved.buffer, saved.caption);
        }

        // 2. The original message cached in memory when it arrived. A quoted
        // preview omits the encrypted media fields, so it is only a last resort.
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

        const item = imageMessage || videoMessage;

        // Without the media key nothing can be decrypted, so do not even try.
        if (!hasBytes(item.mediaKey) || !(item.directPath || item.url)) {
            console.log("[VV] No media key for", contextInfo.stanzaId, "- WhatsApp did not deliver this view-once to the bot (see WA_BROWSER).");
            return sock.sendMessage(jid, { text: t("tools.vv_not_cached") });
        }

        try {
            const buffer = await downloadMediaMessage(
                originalMessage,
                "buffer",
                {},
                { logger: sock.logger, reuploadRequest: sock.updateMediaMessage }
            );

            return sendMedia(sock, jid, imageMessage ? "image" : "video", buffer, item.caption);
        } catch (err) {
            console.log("[VV] View-once media retrieval failed:", err?.message || err);
            const gone = isGone(err);
            await sock.sendMessage(jid, { text: gone ? t("tools.vv_expired") : t("tools.vv_failed") });
        }
    }
};
