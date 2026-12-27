const { t } = require("../../lib/lang");
const moderation = require("../../lib/groupModeration");
const identity = require("../../lib/identity");

// Reasons are stored in English; translate the known ones when showing them.
const REASONS = {
    "Warning limit reached": "admin.reason_warn_limit",
    "Manual group warning": "admin.reason_manual_warning",
    "Three warnings reached": "admin.reason_three_warnings",
    "Participant removed from group": "admin.reason_removed",
    "Participant added to group": "admin.reason_added",
    "Group Status mention detected": "admin.reason_status_mention",
    "Link detected": "admin.reason_link",
    "Five text messages within five seconds": "admin.reason_spam",
    "Message sent before slow-mode cooldown elapsed": "admin.reason_slowmode",
    "Message from a muted member": "admin.reason_muted"
};

module.exports = {
    name: "modlog",
    description: "Show recent group moderation and membership events",
    category: "admin",
    permission: "admin",
    usage: ".modlog [1-50]",
    execute: async (sock, msg, args) => {
        const group = msg.key.remoteJid;
        if (!group?.endsWith("@g.us")) {
            return sock.sendMessage(group, { text: t(group, "group_only") });
        }

        const requested = Number.parseInt(args[0], 10);
        const limit = Number.isInteger(requested) ? Math.min(Math.max(requested, 1), 50) : 10;
        const entries = moderation.list(group, limit);
        if (!entries.length) {
            return sock.sendMessage(group, { text: t(group, "admin.modlog_empty") });
        }

        const lines = entries.map((entry, index) => {
            const date = new Date(entry.at).toLocaleString(t(group, "date_locale"));
            const actor = entry.actor ? identity.normalize(entry.actor).split("@")[0] : t(group, "admin.modlog_system");
            const target = entry.target ? " → " + identity.normalize(entry.target).split("@")[0] : "";
            const reason = entry.reason ? " — " + (REASONS[entry.reason] ? t(group, REASONS[entry.reason]) : entry.reason) : "";
            return `${index + 1}. [${date}] ${entry.type} | ${actor}${target}${reason}`;
        });

        return sock.sendMessage(group, {
            text: `${t(group, "admin.modlog_title").replace("{count}", entries.length)}\n\n${lines.join("\n")}`
        });
    }
};
