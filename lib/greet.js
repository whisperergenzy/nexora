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

module.exports = { has, add };
