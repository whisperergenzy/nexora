const SENT_MESSAGE_TTL_MS = 60_000;
const MAX_TRACKED_MESSAGES = 1_000;
const sentMessages = new Map();

function prune(now = Date.now()) {
    for (const [id, timestamp] of sentMessages) {
        if (now - timestamp > SENT_MESSAGE_TTL_MS) sentMessages.delete(id);
    }
    while (sentMessages.size > MAX_TRACKED_MESSAGES) {
        sentMessages.delete(sentMessages.keys().next().value);
    }
}

function remember(key) {
    if (!key?.id) return;
    const now = Date.now();
    prune(now);
    sentMessages.set(key.id, now);
    prune(now);
}

function isBotSent(key) {
    if (!key?.fromMe || !key.id) return false;
    const now = Date.now();
    prune(now);
    return sentMessages.has(key.id);
}

module.exports = { remember, isBotSent };
