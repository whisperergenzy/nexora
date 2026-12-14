const sessions = new Map();

module.exports = {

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
