const fs = require("fs");
const path = require("path");

// Recent text messages of the groups where the owner turned .catchup on, kept
// only so the owner can ask for a summary of what they missed. Messages are
// deleted after 24 hours, capped per group, and wiped when .catchup is turned
// off. Writes are throttled so a busy group does not rewrite the file for
// every message.
const DEFAULT_FILE = path.join(__dirname, "../database/catchup.json");

const MAX_MESSAGES = 500;
const MAX_TEXT = 300;
const KEEP_MS = 24 * 60 * 60 * 1000;
const MAX_GROUPS = 50;
const SAVE_DELAY_MS = 3000;

const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);

function clean(text, max = MAX_TEXT) {
    return String(text ?? "").replace(/\s+/g, " ").trim().slice(0, max);
}

function createStore(file = DEFAULT_FILE, { saveDelayMs = SAVE_DELAY_MS } = {}) {
    let groups = null;
    let dirty = false;
    let timer = null;

    function writeNow() {
        if (!dirty) return;
        dirty = false;
        fs.mkdirSync(path.dirname(file), { recursive: true });
        const tempFile = file + "." + process.pid + ".tmp";
        try {
            fs.writeFileSync(tempFile, JSON.stringify({ groups }, null, 2) + "\n", { encoding: "utf8", mode: 0o600 });
            fs.renameSync(tempFile, file);
        } catch (error) {
            dirty = true;
            try { if (fs.existsSync(tempFile)) fs.unlinkSync(tempFile); } catch {}
            console.error("[CATCHUP] Save failed:", error.message);
        }
    }

    function markDirty() {
        dirty = true;
        if (timer) return;
        timer = setTimeout(() => {
            timer = null;
            writeNow();
        }, saveDelayMs);
        if (typeof timer.unref === "function") timer.unref();
    }

    // Writes anything still waiting (used when the process exits and in tests).
    function flush() {
        if (timer) {
            clearTimeout(timer);
            timer = null;
        }
        writeNow();
    }

    function load() {
        if (groups) return groups;
        groups = {};
        try {
            const data = JSON.parse(fs.readFileSync(file, "utf8"));
            if (!isObject(data) || !isObject(data.groups)) throw new Error("Unexpected file format.");
            for (const [jid, group] of Object.entries(data.groups)) {
                if (!isObject(group) || !Array.isArray(group.messages)) continue;
                groups[jid] = {
                    name: clean(group.name, 80),
                    messages: group.messages
                        .filter(item => isObject(item) && Number.isFinite(Number(item.at)))
                        .map(item => ({
                            id: typeof item.id === "string" ? item.id : "",
                            at: Number(item.at),
                            from: clean(item.from, 40),
                            name: clean(item.name, 40),
                            text: clean(item.text),
                            me: Boolean(item.me),
                            forMe: Boolean(item.forMe)
                        }))
                };
            }
        } catch (error) {
            if (error.code !== "ENOENT") {
                console.error("[CATCHUP] Load failed, starting empty:", error.message);
                try { fs.copyFileSync(file, file + ".corrupt-" + Date.now(), fs.constants.COPYFILE_EXCL); } catch {}
            }
        }
        return groups;
    }

    function prune(now) {
        const data = load();
        for (const [jid, group] of Object.entries(data)) {
            group.messages = group.messages.filter(item => now - item.at <= KEEP_MS);
        }
        const jids = Object.keys(data);
        if (jids.length > MAX_GROUPS) {
            const lastAt = jid => data[jid].messages[data[jid].messages.length - 1]?.at || 0;
            jids.sort((a, b) => lastAt(a) - lastAt(b))
                .slice(0, jids.length - MAX_GROUPS)
                .forEach(jid => delete data[jid]);
        }
    }

    // Starts tracking a group (so it shows up in list even before its first message).
    function track(jid, name = "") {
        const data = load();
        if (!data[jid]) data[jid] = { name: "", messages: [] };
        if (name) data[jid].name = clean(name, 80);
        markDirty();
    }

    function add(jid, { id = "", at = Date.now(), from = "", name = "", text = "", me = false, forMe = false } = {}) {
        const data = load();
        if (!data[jid]) data[jid] = { name: "", messages: [] };
        const group = data[jid];

        if (id && group.messages.some(item => item.id === id)) return false; // duplicate delivery

        group.messages.push({ id, at, from: clean(from, 40), name: clean(name, 40), text: clean(text), me: Boolean(me), forMe: Boolean(forMe) });
        // Messages can arrive slightly out of order.
        const last = group.messages[group.messages.length - 2];
        if (last && last.at > at) group.messages.sort((a, b) => a.at - b.at);
        if (group.messages.length > MAX_MESSAGES) group.messages.splice(0, group.messages.length - MAX_MESSAGES);

        prune(Math.max(at, Date.now()));
        markDirty();
        return true;
    }

    function setName(jid, name) {
        const data = load();
        if (!data[jid] || !name) return;
        data[jid].name = clean(name, 80);
        markDirty();
    }

    // Messages since a point in time, oldest first.
    function messages(jid, { since = 0 } = {}) {
        return (load()[jid]?.messages || [])
            .filter(item => item.at >= since)
            .map(item => ({ ...item }));
    }

    function name(jid) {
        return load()[jid]?.name || "";
    }

    function list() {
        return Object.entries(load())
            .map(([jid, group]) => ({
                jid,
                name: group.name,
                count: group.messages.length,
                since: group.messages[0]?.at || 0
            }))
            .sort((a, b) => (a.name || a.jid).localeCompare(b.name || b.jid));
    }

    function clear(jid) {
        const data = load();
        if (!data[jid]) return 0;
        const count = data[jid].messages.length;
        delete data[jid];
        markDirty();
        return count;
    }

    return { track, add, setName, messages, name, list, clear, flush };
}

const defaultStore = createStore();
process.on("exit", () => {
    try { defaultStore.flush(); } catch {}
});

module.exports = { ...defaultStore, createStore, MAX_MESSAGES, KEEP_MS };
