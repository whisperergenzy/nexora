const sessions = new Map();

module.exports = {

    // Start only when this chat has no unexpired interactive session.
    start(id, data) {
        const current = sessions.get(id);
        if (current) {
            if (!Number.isFinite(current.expires) || current.expires > Date.now()) return false;
            sessions.delete(id);
        }
        sessions.set(id, data);
        return true;
    },

    // Update an existing multi-step session.
    set(id, data) {
        sessions.set(id, data);
    },

    get(id) {
        return sessions.get(id);
    },

    has(id) {
        return sessions.has(id);
    },

    delete(id) {
        sessions.delete(id);
    },

    // Prevent an old timeout from deleting a newer session for the same chat.
    deleteIfCurrent(id, expected) {
        if (sessions.get(id) !== expected) return false;
        return sessions.delete(id);
    }

};
