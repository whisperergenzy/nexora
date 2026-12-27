const identity = require("./identity");

const MAX_SECONDS = 3600;
const UNITS = { s: 1, m: 60, h: 3600 };

// "group:sender" -> { last: time of last accepted message, notified: boolean }
const timers = new Map();

// "30s", "5m", "1h" or a bare number of seconds. Returns null if invalid.
function parse(value) {
    const match = /^(\d+)([smh]?)$/.exec(String(value || "").toLowerCase());
    if (!match) return null;
    const seconds = Number(match[1]) * UNITS[match[2] || "s"];
    return seconds >= 1 && seconds <= MAX_SECONDS ? seconds : null;
}

function format(seconds) {
    if (seconds % 3600 === 0) return `${seconds / 3600}h`;
    if (seconds % 60 === 0) return `${seconds / 60}m`;
    return `${seconds}s`;
}

// Records a message. A message sent too early is not allowed, and only the
// first one of each waiting period asks for a notice.
function check(group, sender, delay, now = Date.now()) {
    const key = `${group}:${sender}`;
    const timer = timers.get(key);
    if (timer && now - timer.last < delay * 1000) {
        const notify = !timer.notified;
        timer.notified = true;
        return { allowed: false, notify, remaining: Math.ceil((delay * 1000 - (now - timer.last)) / 1000) };
    }
    timers.set(key, { last: now, notified: false });
    return { allowed: true };
}

function clear(group) {
    for (const key of timers.keys()) {
        if (key.startsWith(`${group}:`)) timers.delete(key);
    }
}

function botIsAdmin(sock, metadata) {
    const botIds = [sock.user?.id, sock.user?.lid]
        .filter(Boolean).map(identity.normalize);
    return (metadata.participants || []).some(participant =>
        participant.admin &&
        [participant.id, participant.jid, participant.lid, participant.phoneNumber]
            .filter(Boolean).map(identity.normalize).some(id => botIds.includes(id))
    );
}

module.exports = { MAX_SECONDS, parse, format, check, clear, botIsAdmin };
