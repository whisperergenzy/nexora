// libsignal prints whole session objects, including private keys.
const METHODS = ["log", "info", "warn", "error", "debug"];

function isSession(value) {
    return Boolean(value) && typeof value === "object" &&
        ("currentRatchet" in value || "_chains" in value || "indexInfo" in value);
}

// Call after any other console override so the session is removed first.
function install(target = console) {
    for (const method of METHODS) {
        const next = target[method].bind(target);
        target[method] = (...args) => next(...args.map(arg =>
            isSession(arg) ? "[REDACTED: session keys]" : arg
        ));
    }
}

module.exports = { install };
