const { downloadMediaMessage, normalizeMessageContent } = require("@whiskeysockets/baileys");

const identity = require("./identity");

// Sends a copy of a status through `send`. Returns false when there is nothing
// to copy (reactions, protocol messages, key distribution).
async function saveStatus(sock, message, send, download = downloadMediaMessage) {
    const content = normalizeMessageContent(message.message);
    if (!content) return false;

    const poster = identity.normalize(message.key.participantAlt || message.key.participant || "") || "unknown";
    const header = `📌 Status from +${poster}${message.pushName ? ` (${message.pushName})` : ""}`;

    if (content.imageMessage || content.videoMessage || content.audioMessage) {
        const buffer = await download(message, "buffer", {}, { logger: sock.logger, reuploadRequest: sock.updateMediaMessage });
        if (content.imageMessage) {
            const caption = content.imageMessage.caption;
            await send({ image: buffer, caption: caption ? `${header}\n\n${caption}` : header });
        } else if (content.videoMessage) {
            const caption = content.videoMessage.caption;
            await send({ video: buffer, caption: caption ? `${header}\n\n${caption}` : header });
        } else {
            await send({ text: header });
            await send({ audio: buffer, mimetype: content.audioMessage.mimetype || "audio/ogg; codecs=opus", ptt: Boolean(content.audioMessage.ptt) });
        }
        return true;
    }

    const text = content.conversation || content.extendedTextMessage?.text;
    if (!text) return false;
    await send({ text: `${header}\n\n${text}` });
    return true;
}

module.exports = { saveStatus };
