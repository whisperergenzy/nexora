const { downloadMediaMessage } = require("@whiskeysockets/baileys");
const settings = require("../lib/settings");
const store = require("../lib/viewonce");
const { timestampMs } = require("../lib/chatText");

const MAX_AGE_MS = 10 * 60 * 1000;

// One download at a time, so a burst of media cannot pile up in memory.
let queue = Promise.resolve();

async function saveOne(sock, msg, found) {
    try {
        const buffer = await downloadMediaMessage(
            msg,
            "buffer",
            {},
            { logger: sock.logger, reuploadRequest: sock.updateMediaMessage }
        );
        store.save(msg.key.id, {
            buffer,
            type: found.type,
            caption: found.media.caption || "",
            mimetype: found.media.mimetype || ""
        });
    } catch (error) {
        console.log("[VV] Could not save view-once media:", error?.message || error);
    }
}

// With .vv on, downloads view-once photos and videos as soon as they arrive.
module.exports = {
    name: "viewonce",
    trigger: "messages.upsert",

    execute: async (sock, msg) => {
        if (!msg?.key?.id || !msg.message) return;
        if (!settings.get("global").viewonce_save) return;

        const found = store.findViewOnce(msg.message);
        if (!found) return;
        if (Date.now() - timestampMs(msg) > MAX_AGE_MS) return; // history sync, already opened

        // Not awaited: other events must not wait for the download.
        queue = queue.then(() => saveOne(sock, msg, found));
    }
};
