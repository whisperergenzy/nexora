const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const FILE = path.join(__dirname, "../database/group-moderation.json");
const MAX_EVENTS_PER_GROUP = 200;
const MAX_GROUPS = 100;

function isRecord(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

function load() {
    try {
        fs.mkdirSync(path.dirname(FILE), { recursive: true });
        if (!fs.existsSync(FILE)) return {};
        const parsed = JSON.parse(fs.readFileSync(FILE, "utf8"));
        if (!isRecord(parsed)) throw new Error("Audit data must be an object.");
        return parsed;
    } catch (error) {
        console.error("[GROUP MODERATION] Audit load failed:", error.message);
        try {
            if (fs.existsSync(FILE)) {
                const backup = FILE + ".corrupt-" + new Date().toISOString().replace(/[:.]/g, "-");
                fs.copyFileSync(FILE, backup, fs.constants.COPYFILE_EXCL);
                console.error("[GROUP MODERATION] Preserved damaged audit file:", backup);
            }
        } catch (backupError) {
            console.error("[GROUP MODERATION] Could not preserve damaged audit file:", backupError.message);
        }
        return {};
    }
}

function save(data) {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    const temp = FILE + "." + process.pid + ".tmp";
    try {
        fs.writeFileSync(temp, JSON.stringify(data, null, 2) + "\n", {
            encoding: "utf8",
            mode: 0o600
        });
        fs.renameSync(temp, FILE);
    } catch (error) {
        try { if (fs.existsSync(temp)) fs.unlinkSync(temp); } catch (_) {}
        throw error;
    }
}

function clean(value, max = 120) {
    if (value === undefined || value === null) return null;
    return String(value).replace(/[\r\n\t]/g, " ").trim().slice(0, max) || null;
}

function record(group, event = {}) {
    if (typeof group !== "string" || !group.endsWith("@g.us")) return null;
    const type = clean(event.type, 48);
    if (!type) throw new TypeError("A moderation event type is required.");

    const data = load();
    const events = Array.isArray(data[group]) ? data[group] : [];
    const entry = {
        id: crypto.randomUUID(),
        at: Date.now(),
        type,
        actor: clean(event.actor, 96),
        target: clean(event.target, 96),
        reason: clean(event.reason, 180),
        details: clean(event.details, 180)
    };
    events.push(entry);
    data[group] = events.slice(-MAX_EVENTS_PER_GROUP);

    const groups = Object.keys(data);
    if (groups.length > MAX_GROUPS) {
        groups.sort((a, b) => {
            const aLast = data[a]?.[data[a].length - 1]?.at || 0;
            const bLast = data[b]?.[data[b].length - 1]?.at || 0;
            return bLast - aLast;
        });
        for (const oldGroup of groups.slice(MAX_GROUPS)) delete data[oldGroup];
    }

    save(data);
    return entry;
}

function list(group, limit = 10) {
    const safeLimit = Math.min(Math.max(Number.parseInt(limit, 10) || 10, 1), 50);
    const events = load()[group];
    return (Array.isArray(events) ? events : []).slice(-safeLimit).reverse();
}

function summary(group, since = 0) {
    const events = load()[group];
    const recent = (Array.isArray(events) ? events : []).filter(item =>
        Number(item.at) >= Number(since || 0)
    );
    const byType = {};
    for (const item of recent) {
        byType[item.type] = (byType[item.type] || 0) + 1;
    }
    return { total: recent.length, byType, latest: recent.length ? recent[recent.length - 1] : null };
}

module.exports = { record, list, summary, MAX_EVENTS_PER_GROUP };
