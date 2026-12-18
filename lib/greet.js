const fs = require("fs");
const path = require("path");

// Private chats the bot has already seen. A chat is "new" only the first time
// it appears here, so a contact is greeted once, not on every message.
const file = path.join(__dirname, "../database/greeted.json");

let seen = null;

function save() {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tempFile = file + "." + process.pid + ".tmp";
    try {
        fs.writeFileSync(tempFile, JSON.stringify([...seen], null, 2) + "\n", { encoding: "utf8", mode: 0o600 });
        fs.renameSync(tempFile, file);
    } catch (error) {
        try { if (fs.existsSync(tempFile)) fs.unlinkSync(tempFile); } catch {}
        console.error("[GREET] Save failed:", error.message);
    }
}

function load() {
    if (seen) return seen;
    try {
        const data = JSON.parse(fs.readFileSync(file, "utf8"));
        seen = new Set(Array.isArray(data) ? data : []);
    } catch (error) {
        seen = new Set();
        if (error.code !== "ENOENT") {
            // Keep a damaged file instead of silently overwriting it, otherwise
            // every known contact would be greeted again.
            console.error("[GREET] Load failed, starting empty:", error.message);
            try {
                fs.copyFileSync(file, file + ".corrupt-" + Date.now(), fs.constants.COPYFILE_EXCL);
            } catch {}
        }
    }
    return seen;
}

function has(ids) {
    const set = load();
    return ids.some(id => set.has(id));
}

function add(ids) {
    const set = load();
    let changed = false;
    for (const id of ids) {
        if (!set.has(id)) {
            set.add(id);
            changed = true;
        }
    }
    if (changed) save();
}

// Baileys keeps one session file per person it exchanged messages with:
//   session-<user>.<device>.json          (LID users: <user>_1)
//   lid-mapping-<phone>.json / lid-mapping-<lid>_reverse.json  (phone <-> LID)
// and one sender-key file per group member:
//   sender-key-<group>--<user>--<device>.json
const SESSION_FILE = /^session-(\d+)(?:_\d+)?\.\d+\.json$/;
const SENDER_KEY_FILE = /^sender-key-.+--(\d+)(?:_\d+)?--\d+\.json$/;

function readMappedUser(file) {
    try {
        const digits = String(JSON.parse(fs.readFileSync(file, "utf8")) ?? "").replace(/\D/g, "");
        return digits || null;
    } catch {
        return null;
    }
}

// Phone number plus its LID (or the reverse) when Baileys knows the mapping.
function idsFor(user, dir = path.resolve("./session")) {
    const alias =
        readMappedUser(path.join(dir, `lid-mapping-${user}.json`)) ||
        readMappedUser(path.join(dir, `lid-mapping-${user}_reverse.json`));
    return alias ? [user, alias] : [user];
}

// Forget these chats so their next message counts as a new chat again.
function remove(ids) {
    const set = load();
    let changed = false;
    for (const id of ids) {
        if (set.delete(id)) changed = true;
    }
    if (changed) save();
    return changed;
}

// Forget every chat (undo seeding and tracking). Returns how many were forgotten.
function clear() {
    const set = load();
    const count = set.size;
    set.clear();
    save();
    return count;
}

// Mark everyone the bot already has a session with as "already seen", so only
// contacts that appear after this point are treated as new chats.
// Group members get a session too (they send the bot their group keys), so with
// strict = true anyone who shares a group with the bot is skipped instead.
function seedFromSessions({ dir = path.resolve("./session"), strict = false, exclude = [] } = {}) {
    let files;
    try {
        files = fs.readdirSync(dir);
    } catch {
        return 0;
    }

    const skip = new Set(exclude.filter(Boolean));
    const groupMembers = new Set();
    if (strict) {
        for (const name of files) {
            const match = SENDER_KEY_FILE.exec(name);
            if (match) groupMembers.add(match[1]);
        }
    }

    const contacts = new Set();
    const ids = new Set();
    for (const name of files) {
        const match = SESSION_FILE.exec(name);
        if (!match) continue;
        const user = match[1];
        const alias = idsFor(user, dir)[1];
        if (skip.has(user) || (alias && skip.has(alias))) continue;
        if (strict && (groupMembers.has(user) || (alias && groupMembers.has(alias)))) continue;
        contacts.add(user);
        ids.add(user);
        if (alias) ids.add(alias);
    }

    add([...ids]);
    return contacts.size;
}

module.exports = { has, add, remove, clear, idsFor, seedFromSessions };
