const fs = require("fs");
const path = require("path");

const file = path.join(__dirname, "../database/settings.json");
const DEFAULTS = {
    global: {
        autoreact: false,
        autotyping: false,
        autorecording: false,
        autoread: false,
        anticall: false,
        antidelete: false
    }
};

const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);

function mergeDefaults(data) {
    if (!isObject(data)) return { ...DEFAULTS, global: { ...DEFAULTS.global } };
    return { ...data, global: { ...DEFAULTS.global, ...(isObject(data.global) ? data.global : {}) } };
}

function load() {
    try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        if (!fs.existsSync(file)) {
            save(DEFAULTS);
            return mergeDefaults(DEFAULTS);
        }
        const data = JSON.parse(fs.readFileSync(file, "utf8"));
        if (!isObject(data)) throw new Error("Settings file root must be a JSON object.");
        return mergeDefaults(data);
    } catch (error) {
        console.error("[SETTINGS] Load failed; using defaults:", error.message);
        return mergeDefaults(DEFAULTS);
    }
}

function save(data) {
    if (!isObject(data)) throw new TypeError("Settings data must be an object.");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tempFile = file + "." + process.pid + ".tmp";
    try {
        fs.writeFileSync(tempFile, JSON.stringify(data, null, 2) + "\n", { encoding: "utf8", mode: 0o600 });
        fs.renameSync(tempFile, file);
    } catch (error) {
        try { if (fs.existsSync(tempFile)) fs.unlinkSync(tempFile); }
        catch (cleanupError) { console.error("[SETTINGS] Temp cleanup failed:", cleanupError.message); }
        throw error;
    }
}

function get(group) {
    const data = load();
    return isObject(data[group]) ? data[group] : DEFAULTS[group] || {};
}

function set(group, key, value) {
    if (typeof group !== "string" || !group.trim() || typeof key !== "string" || !key.trim()) {
        throw new TypeError("Settings group and key must be non-empty strings.");
    }
    const data = load();
    if (!isObject(data[group])) data[group] = {};
    data[group][key] = value;
    save(data);
    console.log("[SETTINGS] Updated " + group + "." + key);
}

module.exports = { get, set, load, save, DEFAULTS };
