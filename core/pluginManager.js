const fs = require("fs");
const path = require("path");

function loadPlugins() {
    const plugins = new Map();
    const directory = path.join(__dirname, "../plugins");
    let files;
    try {
        files = fs.readdirSync(directory).filter(file => file.endsWith(".js")).sort();
    } catch (error) {
        if (error.code === "ENOENT") {
            console.info("[PLUGIN LOADER] No plugins directory found; skipping optional plugins.");
        } else {
            console.error("[PLUGIN LOADER] Directory read failed:", error.message);
        }
        return plugins;
    }

    const claimed = new Set();
    for (const file of files) {
        try {
            const plugin = require(path.join(directory, file));
            if (!plugin || typeof plugin.name !== "string" || !plugin.name.trim() || typeof plugin.execute !== "function") {
                console.warn("[PLUGIN LOADER] Invalid plugin skipped:", file);
                continue;
            }
            const names = [plugin.name, ...(Array.isArray(plugin.alias) ? plugin.alias : [])]
                .map(name => typeof name === "string" ? name.trim().toLowerCase() : "")
                .filter(Boolean);
            if (!names.length || new Set(names).size !== names.length || names.some(name => claimed.has(name))) {
                console.warn("[PLUGIN LOADER] Duplicate or invalid alias skipped:", file);
                continue;
            }
            names.forEach(name => { claimed.add(name); plugins.set(name, plugin); });
            console.log("[PLUGIN LOADER] Loaded:", plugin.name);
        } catch (error) {
            console.error("[PLUGIN LOADER] Plugin failed:", file, error.stack || error.message);
        }
    }
    return plugins;
}

module.exports = { loadPlugins };
