const settings = require("./settings");

// These must stay usable, otherwise a disabled command could never be restored.
const PROTECTED = new Set(["disable", "enable"]);

function list() {
    const stored = settings.get("global").disabledCommands;
    return Array.isArray(stored) ? stored : [];
}

function isDisabled(name) {
    const key = String(name || "").toLowerCase();
    return !PROTECTED.has(key) && list().includes(key);
}

function isProtected(name) {
    return PROTECTED.has(String(name || "").toLowerCase());
}

// Returns false when the command is already in the requested state.
function setDisabled(name, disabled) {
    const key = String(name || "").toLowerCase();
    const current = list();
    if (current.includes(key) === disabled) return false;

    settings.set(
        "global",
        "disabledCommands",
        disabled
            ? [...current, key].sort()
            : current.filter(item => item !== key)
    );
    return true;
}

// Accepts "kickall", ".kickall" or an alias and returns the main command name.
function resolveName(input) {
    const { commands } = require("../handler");
    const prefix = settings.get("global").prefix || ".";
    let key = String(input || "").trim().toLowerCase();

    if (key.startsWith(prefix)) key = key.slice(prefix.length);
    else if (key.startsWith(".")) key = key.slice(1);

    const command = commands.get(key);
    return command ? String(command.name || key).toLowerCase() : null;
}

module.exports = { list, isDisabled, isProtected, setDisabled, resolveName };
