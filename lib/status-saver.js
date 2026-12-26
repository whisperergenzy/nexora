const fs = require("fs");
const { downloadMediaMessage, normalizeMessageContent } = require("@whiskeysockets/baileys");

const identity = require("./identity");
const settings = require("./settings");

// Statuses live 24h. After a disconnect WhatsApp redelivers the ones that were
// missed while offline, so the age limit must cover the whole lifetime.
const MAX_AGE_SECONDS = 24 * 60 * 60;
const SAVE_ATTEMPTS = 3;
// How long to wait before asking the phone again for an unreadable status.
const ASK_PHONE_DELAYS_MS = [30 * 1000, 2 * 60 * 1000, 10 * 60 * 1000];
const SEEN_FILE = "./database/status-seen.json";

// The parts of a status that can be copied. A partly decrypted status carries
// only encryption data, which must not count as the status itself.
function readable(message) {
    const content = normalizeMessageContent(message);
    const copyable = content?.imageMessage || content?.videoMessage || content?.audioMessage ||
        content?.conversation || content?.extendedTextMessage?.text;
    return copyable ? content : null;
}

function createStatusSaver(sock, send, {
    download = downloadMediaMessage,
    seenFile = SEEN_FILE,
    askDelays = ASK_PHONE_DELAYS_MS,
    retryDelayMs = 2000
} = {}) {
    let seen;
    try { seen = new Set(JSON.parse(fs.readFileSync(seenFile, "utf8"))); } catch { seen = new Set(); }
    const waiting = new Map(); // status id -> timer
    let queue = Promise.resolve();

    const who = msg => msg.key.participantAlt || msg.key.participant || "unknown";

    function markSeen(id) {
        seen.add(id);
        if (seen.size > 1000) seen.delete(seen.values().next().value);
        try { fs.writeFileSync(seenFile, JSON.stringify([...seen])); } catch { /* best effort */ }
    }

    function stopWaiting(id) {
        clearTimeout(waiting.get(id));
        waiting.delete(id);
    }

    function askPhone(msg, attempt = 0) {
        const id = msg.key.id;
        if (attempt >= askDelays.length) {
            waiting.delete(id);
            console.log(`[STATUS-SAVER] Gave up on ${id} from ${who(msg)}: never received its content`);
            return;
        }
        const timer = setTimeout(async () => {
            if (!settings.get("global").status_saver) return waiting.delete(id);
            try {
                // The answer arrives as a normal messages.upsert.
                await sock.requestPlaceholderResend({ ...msg.key }, {
                    key: { ...msg.key },
                    messageTimestamp: msg.messageTimestamp,
                    pushName: msg.pushName
                });
            } catch (error) {
                console.log(`[STATUS-SAVER] Could not ask the phone for ${id}:`, error.message);
            }
            if (waiting.get(id) === timer) askPhone(msg, attempt + 1);
        }, askDelays[attempt]);
        timer.unref?.();
        waiting.set(id, timer);
    }

    function isOwn(msg) {
        if (msg.key.fromMe) return true;
        const mine = [sock.user?.id, sock.user?.lid].filter(Boolean).map(identity.normalize);
        const poster = [msg.key.participant, msg.key.participantAlt].filter(Boolean).map(identity.normalize);
        return poster.some(id => mine.includes(id));
    }

    async function copy(msg, content) {
        const poster = identity.normalize(msg.key.participantAlt || msg.key.participant || "") || "unknown";
        const header = `📌 Status from +${poster}${msg.pushName ? ` (${msg.pushName})` : ""}`;

        if (content.imageMessage || content.videoMessage || content.audioMessage) {
            const buffer = await download(msg, "buffer", {}, { logger: sock.logger, reuploadRequest: sock.updateMediaMessage });
            if (content.imageMessage) {
                const caption = content.imageMessage.caption;
                return send({ image: buffer, caption: caption ? `${header}\n\n${caption}` : header });
            }
            if (content.videoMessage) {
                const caption = content.videoMessage.caption;
                return send({ video: buffer, caption: caption ? `${header}\n\n${caption}` : header });
            }
            await send({ text: header });
            return send({ audio: buffer, mimetype: content.audioMessage.mimetype || "audio/ogg; codecs=opus", ptt: Boolean(content.audioMessage.ptt) });
        }

        return send({ text: `${header}\n\n${content.conversation || content.extendedTextMessage.text}` });
    }

    async function saveWithRetries(msg, content) {
        const id = msg.key.id;
        let lastError;
        for (let attempt = 1; attempt <= SAVE_ATTEMPTS; attempt++) {
            try {
                await copy(msg, content);
                markSeen(id);
                console.log(`[STATUS-SAVER] Saved status ${id} from ${who(msg)}`);
                return;
            } catch (error) {
                lastError = error;
                if (attempt < SAVE_ATTEMPTS) await new Promise(r => setTimeout(r, retryDelayMs * attempt));
            }
        }
        seen.delete(id);
        console.error(`[STATUS-SAVER] Save failed for ${id} after ${SAVE_ATTEMPTS} attempts:`, lastError?.message || lastError);
    }

    function handle(messages) {
        for (const msg of messages || []) {
            if (!msg?.key?.id || msg.key.remoteJid !== "status@broadcast") continue;
            if (!settings.get("global").status_saver) break;
            const id = msg.key.id;
            if (isOwn(msg) || seen.has(id)) continue;

            const age = Date.now() / 1000 - Number(msg.messageTimestamp);
            if (Number(msg.messageTimestamp) && age > MAX_AGE_SECONDS) continue;

            const content = readable(msg.message);
            if (!content) {
                // No content, or a failed decryption (messageStubType is set).
                // Reactions and deletions are neither and are ignored.
                if ((!msg.message || msg.messageStubType) && !waiting.has(id)) {
                    console.log(`[STATUS-SAVER] Waiting for content of ${id} from ${who(msg)}`);
                    askPhone(msg);
                }
                continue;
            }

            stopWaiting(id);
            // Claim the id now so a duplicate delivery cannot queue it twice; it is
            // released again if every attempt fails so a redelivery can retry.
            seen.add(id);
            queue = queue.then(() => saveWithRetries(msg, content));
        }
    }

    return { handle, idle: () => queue };
}

module.exports = { createStatusSaver, readable };
