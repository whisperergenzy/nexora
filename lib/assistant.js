const fs = require("fs");
const path = require("path");

// Conversations the AI assistant is having (or has had) with people who wrote
// to the owner while the owner was unavailable. Chats the owner takes over
// are deleted. Delivered conversations are deleted too, unless they are still
// going. Nothing here is a permanent log.
const DEFAULT_FILE = path.join(__dirname, "../database/assistant.json");

const MAX_MESSAGES = 12;
const MAX_TEXT = 400;
const MAX_REPLIES = 6;
const MAX_CHATS = 200;
const HANDOFF_MS = 6 * 60 * 60 * 1000;
const REOPEN_MS = 12 * 60 * 60 * 1000;
const IDLE_KEEP_MS = 48 * 60 * 60 * 1000;

const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);

function clean(text, max = MAX_TEXT) {
    return String(text ?? "").replace(/\s+/g, " ").trim().slice(0, max);
}

// Should the assistant answer this chat? Used by the assistant itself and by
// features that must not answer the same message (the new-chat greeting).
function isEngaged(config, ids, chatSettings = {}) {
    if (!config?.assistant_enabled) return false;
    if (chatSettings?.ai) return false; // per-chat .ai on already answers this chat
    const skipped = Array.isArray(config.assistant_skip) ? config.assistant_skip : [];
    return !ids.some(id => skipped.includes(id));
}

function createStore(file = DEFAULT_FILE) {
    let state = null;

    function save() {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        const tempFile = file + "." + process.pid + ".tmp";
        try {
            fs.writeFileSync(tempFile, JSON.stringify(state, null, 2) + "\n", { encoding: "utf8", mode: 0o600 });
            fs.renameSync(tempFile, file);
        } catch (error) {
            try { if (fs.existsSync(tempFile)) fs.unlinkSync(tempFile); } catch {}
            console.error("[ASSISTANT] Save failed:", error.message);
        }
    }

    function load() {
        if (state) return state;
        state = { chats: {}, handoff: {} };
        try {
            const data = JSON.parse(fs.readFileSync(file, "utf8"));
            if (!isObject(data)) throw new Error("Root must be an object.");
            if (isObject(data.handoff)) {
                for (const [id, until] of Object.entries(data.handoff)) {
                    if (Number.isFinite(Number(until))) state.handoff[id] = Number(until);
                }
            }
            for (const [key, chat] of Object.entries(isObject(data.chats) ? data.chats : {})) {
                if (!isObject(chat) || !Array.isArray(chat.messages)) continue;
                state.chats[key] = {
                    ids: Array.isArray(chat.ids) ? chat.ids.filter(id => typeof id === "string") : [key],
                    jid: typeof chat.jid === "string" ? chat.jid : null,
                    name: clean(chat.name, 60),
                    number: typeof chat.number === "string" ? chat.number.replace(/\D/g, "").slice(0, 20) : "",
                    status: chat.status === "done" ? "done" : "active",
                    replies: Number(chat.replies) || 0,
                    urgent: Boolean(chat.urgent),
                    urgentNotified: Boolean(chat.urgentNotified),
                    summary: clean(chat.summary, 160),
                    firstAt: Number(chat.firstAt) || 0,
                    lastAt: Number(chat.lastAt) || 0,
                    reportedAt: Number(chat.reportedAt) || 0,
                    messages: chat.messages
                        .filter(item => isObject(item) && (item.from === "them" || item.from === "assistant"))
                        .map(item => ({ from: item.from, text: clean(item.text), at: Number(item.at) || 0 }))
                };
            }
        } catch (error) {
            if (error.code !== "ENOENT") {
                console.error("[ASSISTANT] Load failed, starting empty:", error.message);
                try { fs.copyFileSync(file, file + ".corrupt-" + Date.now(), fs.constants.COPYFILE_EXCL); } catch {}
            }
        }
        return state;
    }

    function prune(now = Date.now()) {
        const data = load();
        for (const [id, until] of Object.entries(data.handoff)) {
            if (until <= now) delete data.handoff[id];
        }
        for (const [key, chat] of Object.entries(data.chats)) {
            if (now - chat.lastAt > IDLE_KEEP_MS) delete data.chats[key];
        }
        const keys = Object.keys(data.chats);
        if (keys.length > MAX_CHATS) {
            keys
                .sort((a, b) => data.chats[a].lastAt - data.chats[b].lastAt)
                .slice(0, keys.length - MAX_CHATS)
                .forEach(key => delete data.chats[key]);
        }
    }

    // The same person can appear as a phone JID or a LID, so a chat is found
    // through any of its known ids.
    function findKey(ids) {
        const { chats } = load();
        for (const [key, chat] of Object.entries(chats)) {
            if (chat.ids.some(id => ids.includes(id))) return key;
        }
        return null;
    }

    function view(key) {
        const chat = load().chats[key];
        return chat ? { key, ...chat, messages: chat.messages.map(item => ({ ...item })) } : null;
    }

    function get(ids) {
        const key = findKey(ids);
        return key ? view(key) : null;
    }

    function isHandedOff(ids, now = Date.now()) {
        const { handoff } = load();
        return ids.some(id => (handoff[id] || 0) > now);
    }

    // The owner wrote to this chat: they are handling it, so the assistant
    // steps back for a while and the collected conversation is dropped.
    function handoff(ids, now = Date.now()) {
        const data = load();
        const key = findKey(ids);
        if (key) delete data.chats[key];
        for (const id of ids) data.handoff[id] = now + HANDOFF_MS;
        prune(now);
        save();
    }

    // The other person wrote to the owner.
    function appendIncoming(ids, { text = "", at = Date.now(), name = "", jid = null, number = "" } = {}) {
        const data = load();
        let key = findKey(ids);
        if (!key) {
            key = ids[0];
            data.chats[key] = {
                ids: [], jid: null, name: "", number: "", status: "active", replies: 0,
                urgent: false, urgentNotified: false, summary: "", firstAt: at, lastAt: at,
                reportedAt: 0, messages: []
            };
        }
        const chat = data.chats[key];
        for (const id of ids) if (!chat.ids.includes(id)) chat.ids.push(id);
        if (jid) chat.jid = jid;
        if (name) chat.name = clean(name, 60);
        if (number) chat.number = String(number).replace(/\D/g, "").slice(0, 20);

        // A finished conversation starts over after a long silence.
        if (chat.status === "done" && at - chat.lastAt > REOPEN_MS) {
            chat.status = "active";
            chat.replies = 0;
            chat.urgentNotified = false;
        }

        chat.messages.push({ from: "them", text: clean(text), at });
        if (chat.messages.length > MAX_MESSAGES) chat.messages.splice(0, chat.messages.length - MAX_MESSAGES);
        chat.lastAt = Math.max(chat.lastAt, at);
        prune(at);
        save();
        return view(key);
    }

    // The assistant sent a reply. Returns whether the chat just became urgent.
    function appendAssistant(ids, { text = "", done = false, urgent = false, summary = "", at = Date.now() } = {}) {
        const data = load();
        const key = findKey(ids);
        if (!key) return { becameUrgent: false, chat: null };
        const chat = data.chats[key];

        chat.messages.push({ from: "assistant", text: clean(text), at });
        if (chat.messages.length > MAX_MESSAGES) chat.messages.splice(0, chat.messages.length - MAX_MESSAGES);
        chat.replies += 1;
        if (done || chat.replies >= MAX_REPLIES) chat.status = "done";
        if (summary) chat.summary = clean(summary, 160);
        if (urgent) chat.urgent = true;
        chat.lastAt = Math.max(chat.lastAt, at);

        const becameUrgent = chat.urgent && !chat.urgentNotified;
        if (becameUrgent) chat.urgentNotified = true;
        save();
        return { becameUrgent, chat: view(key) };
    }

    // Conversations with something new since the last digest. Urgent first,
    // then the oldest. With commit, finished conversations are removed and
    // ongoing ones are marked as reported.
    function digest({ commit = false, now = Date.now() } = {}) {
        const data = load();
        const items = Object.entries(data.chats)
            .filter(([, chat]) => chat.lastAt > chat.reportedAt)
            .map(([key, chat]) => {
                const theirs = chat.messages.filter(item => item.from === "them");
                return {
                    key,
                    name: chat.name,
                    number: chat.number,
                    urgent: chat.urgent,
                    status: chat.status,
                    summary: chat.summary || theirs[0]?.text || "",
                    count: theirs.length,
                    since: chat.firstAt,
                    last: chat.lastAt
                };
            })
            .sort((a, b) => Number(b.urgent) - Number(a.urgent) || a.since - b.since);

        if (commit && items.length) {
            for (const item of items) {
                if (item.status === "done") delete data.chats[item.key];
                else data.chats[item.key].reportedAt = now;
            }
            save();
        }
        return items;
    }

    function clear() {
        const data = load();
        const count = Object.keys(data.chats).length;
        data.chats = {};
        if (count) save();
        return count;
    }

    return { get, isHandedOff, handoff, appendIncoming, appendAssistant, digest, clear };
}

module.exports = { ...createStore(), createStore, isEngaged, MAX_REPLIES, MAX_MESSAGES, HANDOFF_MS, REOPEN_MS };
