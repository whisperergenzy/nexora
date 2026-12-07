const moderation = require("../../lib/groupModeration");
const identity = require("../../lib/identity");

module.exports = {
    name: "modlog",
    description: "Show recent group moderation and membership events",
    category: "admin",
    permission: "admin",
    usage: ".modlog [1-50]",
    execute: async (sock, msg, args) => {
        const group = msg.key.remoteJid;
        if (!group?.endsWith("@g.us")) {
            return sock.sendMessage(group, { text: "This command only works in groups." });
        }

        const requested = Number.parseInt(args[0], 10);
        const limit = Number.isInteger(requested) ? Math.min(Math.max(requested, 1), 50) : 10;
        const entries = moderation.list(group, limit);
        if (!entries.length) {
            return sock.sendMessage(group, { text: "No group events have been recorded yet." });
        }

        const lines = entries.map((entry, index) => {
            const date = new Date(entry.at).toLocaleString("en-GB");
            const actor = entry.actor ? identity.normalize(entry.actor).split("@")[0] : "system";
            const target = entry.target ? " → " + identity.normalize(entry.target).split("@")[0] : "";
            const reason = entry.reason ? " — " + entry.reason : "";
            return `${index + 1}. [${date}] ${entry.type} | ${actor}${target}${reason}`;
        });

        return sock.sendMessage(group, {
            text: `GROUP MODERATION LOG · ${entries.length} latest events\n\n${lines.join("\n")}`
        });
    }
};
