const fs = require("fs");
const path = require("path");

// View-once photos and videos, kept on disk for a short time when the owner
// turns saving on (.vv on). WhatsApp deletes view-once media from its servers
// as soon as it has been opened, so the only reliable way to retrieve it later
// is to download it the moment it arrives.
const DEFAULT_DIR = path.join(__dirname, "../database/viewonce");

const KEEP_MS = 24 * 60 * 60 * 1000;
const MAX_FILES = 50;
const MAX_BYTES = 25 * 1024 * 1024;

const safeId = id => String(id ?? "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 80);

// Returns { type: "image" | "video", media } for a view-once photo or video, else null.
function findViewOnce(message) {
    let current = message;
    for (let i = 0; i < 4 && current?.ephemeralMessage?.message; i++) current = current.ephemeralMessage.message;

    const wrapped =
        current?.viewOnceMessageV2?.message ||
        current?.viewOnceMessage?.message ||
        current?.viewOnceMessageV2Extension?.message;
    const inner = wrapped || current;
    const media = inner?.imageMessage || inner?.videoMessage;
    if (!media) return null;
    if (!wrapped && !media.viewOnce) return null;
    return { type: inner.imageMessage ? "image" : "video", media };
}

function createStore(dir = DEFAULT_DIR) {
    const metaFile = id => path.join(dir, safeId(id) + ".json");
    const dataFile = id => path.join(dir, safeId(id) + ".bin");

    function remove(id) {
        for (const file of [metaFile(id), dataFile(id)]) {
            try { fs.unlinkSync(file); } catch {}
        }
    }

    function entries() {
        let names = [];
        try { names = fs.readdirSync(dir); } catch { return []; }
        const result = [];
        for (const name of names) {
            if (!name.endsWith(".json")) continue;
            const id = name.slice(0, -5);
            try {
                const meta = JSON.parse(fs.readFileSync(path.join(dir, name), "utf8"));
                result.push({ id, at: Number(meta.at) || 0 });
            } catch {
                remove(id);
            }
        }
        return result.sort((a, b) => a.at - b.at);
    }

    function prune(now = Date.now()) {
        let list = entries();
        for (const item of list) {
            if (now - item.at > KEEP_MS) remove(item.id);
        }
        list = entries();
        for (const item of list.slice(0, Math.max(0, list.length - MAX_FILES))) remove(item.id);
    }

    function save(id, { buffer, type, caption = "", mimetype = "" }) {
        if (!safeId(id) || !Buffer.isBuffer(buffer) || !buffer.length || buffer.length > MAX_BYTES) return false;
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
        const meta = { type, caption: String(caption).slice(0, 1000), mimetype: String(mimetype).slice(0, 100), at: Date.now() };
        fs.writeFileSync(dataFile(id), buffer, { mode: 0o600 });
        fs.writeFileSync(metaFile(id), JSON.stringify(meta), { mode: 0o600 });
        prune();
        return true;
    }

    function get(id) {
        if (!safeId(id)) return null;
        try {
            const meta = JSON.parse(fs.readFileSync(metaFile(id), "utf8"));
            if (Date.now() - Number(meta.at) > KEEP_MS) return remove(id), null;
            return { ...meta, buffer: fs.readFileSync(dataFile(id)) };
        } catch {
            return null;
        }
    }

    function count() {
        return entries().length;
    }

    function clear() {
        const list = entries();
        list.forEach(item => remove(item.id));
        return list.length;
    }

    return { save, get, count, clear, prune };
}

module.exports = { ...createStore(), createStore, findViewOnce, KEEP_MS, MAX_FILES, MAX_BYTES };
