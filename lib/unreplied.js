const fs = require("fs");
const path = require("path");

// Tracks private chats where the other person spoke last and the owner has not
// answered yet. Only unanswered incoming messages are kept (a few short
// snippets per chat). They are deleted as soon as the owner replies, so this
// file never becomes a log of conversations.
const DEFAULT_FILE = path.join(__dirname, "../database/unreplied.json");

const MAX_CHATS = 500;
const MAX_PENDING_PER_CHAT = 5;
const MAX_SNIPPET_LENGTH = 300;
// A chat with nothing pending is only remembered briefly, to ignore late,
// out-of-order deliveries of messages the owner already answered.
const IDLE_KEEP_MS = 24 * 60 * 60 * 1000;

const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);

// WhatsApp message times have one-second precision, so dismissals are stamped
// the same way: anything sent after the dismissal counts as a new message.
const nowSeconds = () => Math.floor(Date.now() / 1000) * 1000;

function clean(text) {
    return String(text ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_SNIPPET_LENGTH);
}

function createStore(file = DEFAULT_FILE) {
    let chats = null;

    function save() {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        const tempFile = file + "." + process.pid + ".tmp";
        try {
            fs.writeFileSync(tempFile, JSON.stringify(chats, null, 2) + "\n", { encoding: "utf8", mode: 0o600 });
            fs.renameSync(tempFile, file);
        } catch (error) {
            try { if (fs.existsSync(tempFile)) fs.unlinkSync(tempFile); } catch {}
            console.error("[UNREPLIED] Save failed:", error.message);
        }
    }

    function prune(now = Date.now()) {
        for (const [key, chat] of Object.entries(chats)) {
            if (!chat.pending.length && now - (chat.replyAt || 0) > IDLE_KEEP_MS) delete chats[key];
        }
        const keys = Object.keys(chats);
        if (keys.length > MAX_CHATS) {
            // Drop the chats that have been quiet the longest.
            keys
                .sort((a, b) => lastActivity(chats[a]) - lastActivity(chats[b]))
                .slice(0, keys.length - MAX_CHATS)
                .forEach(key => delete chats[key]);
        }
    }

    function lastActivity(chat) {
        const lastPending = chat.pending[chat.pending.length - 1]?.at || 0;
        return Math.max(lastPending, chat.replyAt || 0);
    }

    function load() {
        if (chats) return chats;
        chats = {};
        try {
            const data = JSON.parse(fs.readFileSync(file, "utf8"));
            if (!isObject(data)) throw new Error("Root must be an object.");
            for (const [key, chat] of Object.entries(data)) {
                if (!isObject(chat) || !Array.isArray(chat.pending)) continue;
                chats[key] = {
                    ids: Array.isArray(chat.ids) ? chat.ids.filter(id => typeof id === "string") : [key],
                    jid: typeof chat.jid === "string" ? chat.jid : null,
                    name: typeof chat.name === "string" ? chat.name : "",
                    number: typeof chat.number === "string" ? chat.number : "",
                    replyAt: Number(chat.replyAt) || 0,
                    pending: chat.pending
                        .filter(item => isObject(item) && Number.isFinite(Number(item.at)))
                        .map(item => ({ at: Number(item.at), text: clean(item.text) }))
                };
            }
        } catch (error) {
            if (error.code !== "ENOENT") {
                console.error("[UNREPLIED] Load failed, starting empty:", error.message);
                try {
                    fs.copyFileSync(file, file + ".corrupt-" + Date.now(), fs.constants.COPYFILE_EXCL);
                } catch {}
            }
        }
        return chats;
    }

    // The same person can show up under a phone JID and a LID, so a chat is
    // found through any of its known ids.
    function findKey(ids) {
        const data = load();
        for (const [key, chat] of Object.entries(data)) {
            if (chat.ids.some(id => ids.includes(id))) return key;
        }
        return null;
    }

    function ensure(ids, info) {
        const data = load();
        let key = findKey(ids);
        if (!key) {
            key = ids[0];
            data[key] = { ids: [], jid: null, name: "", number: "", replyAt: 0, pending: [] };
        }
        const chat = data[key];
        for (const id of ids) if (!chat.ids.includes(id)) chat.ids.push(id);
        if (info?.jid) chat.jid = info.jid;
        if (info?.name) chat.name = String(info.name).slice(0, 60);
        if (info?.number) chat.number = String(info.number).replace(/\D/g, "").slice(0, 20);
        return chat;
    }

    // The other person wrote to the owner.
    function recordIncoming(ids, { at = Date.now(), text = "", name = "", jid = null, number = "" } = {}) {
        const chat = ensure(ids, { name, jid, number });
        // Stamped before a reply the owner already sent (out-of-order delivery),
        // so it is answered. WhatsApp timestamps have one-second precision: a
        // message stamped in the very same second counts as new.
        if (at < chat.replyAt) return false;
        chat.pending.push({ at, text: clean(text) });
        chat.pending.sort((a, b) => a.at - b.at);
        if (chat.pending.length > MAX_PENDING_PER_CHAT) {
            chat.pending.splice(0, chat.pending.length - MAX_PENDING_PER_CHAT);
        }
        prune();
        save();
        return true;
    }

    // The owner wrote to the chat: everything up to that moment is answered.
    function recordReply(ids, { at = Date.now(), jid = null } = {}) {
        const key = findKey(ids);
        if (!key) {
            // Nothing pending, but remember the reply time for ordering.
            const chat = ensure(ids, { jid });
            chat.replyAt = at;
            prune();
            save();
            return false;
        }
        const chat = ensure(ids, { jid });
        const before = chat.pending.length;
        chat.replyAt = Math.max(chat.replyAt, at);
        chat.pending = chat.pending.filter(item => item.at > at);
        prune();
        save();
        return chat.pending.length !== before;
    }

    // Chats still waiting, oldest wait first. minAgeMs hides the very recent ones.
    function list({ minAgeMs = 0, now = Date.now() } = {}) {
        return Object.entries(load())
            .filter(([, chat]) => chat.pending.length)
            .map(([key, chat]) => ({
                key,
                jid: chat.jid,
                name: chat.name,
                number: chat.number,
                since: chat.pending[0].at,
                last: chat.pending[chat.pending.length - 1].at,
                count: chat.pending.length,
                messages: chat.pending.map(item => item.text)
            }))
            .filter(item => now - item.since >= minAgeMs)
            .sort((a, b) => a.since - b.since);
    }

    // Remove a chat from the waiting list without replying to it.
    function dismiss(key) {
        const data = load();
        if (!data[key] || !data[key].pending.length) return false;
        data[key].pending = [];
        data[key].replyAt = Math.max(data[key].replyAt, nowSeconds());
        save();
        return true;
    }

    function clear() {
        const data = load();
        let count = 0;
        for (const chat of Object.values(data)) {
            if (!chat.pending.length) continue;
            chat.pending = [];
            chat.replyAt = Math.max(chat.replyAt, nowSeconds());
            count++;
        }
        if (count) save();
        return count;
    }

    return { recordIncoming, recordReply, list, dismiss, clear };
}

function formatWait(ms) {
    const minutes = Math.max(0, Math.floor(ms / 60000));
    const days = Math.floor(minutes / 1440);
    const hours = Math.floor((minutes % 1440) / 60);
    const mins = minutes % 60;
    if (days > 0) return hours ? `${days}d ${hours}h` : `${days}d`;
    if (hours > 0) return mins ? `${hours}h ${mins}m` : `${hours}h`;
    return `${Math.max(mins, 1)}m`;
}

// "30m", "2h", "1d" (also "2 h"). Returns milliseconds, or null if invalid.
function parseDuration(value) {
    const match = /^(\d{1,3})\s*([mhd])$/i.exec(String(value || "").trim());
    if (!match) return null;
    const amount = Number(match[1]);
    const unit = { m: 60000, h: 3600000, d: 86400000 }[match[2].toLowerCase()];
    return amount > 0 ? amount * unit : null;
}

module.exports = { ...createStore(), createStore, formatWait, parseDuration, MAX_CHATS, MAX_PENDING_PER_CHAT };
