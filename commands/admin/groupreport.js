const settings = require("../../lib/settings");
const activity = require("../../lib/activity");
const warns = require("../../lib/warns");
const moderation = require("../../lib/groupModeration");
const identity = require("../../lib/identity");

module.exports = {
    name: "groupreport",
    description: "Show group activity, moderation and configuration health",
    category: "admin",
    permission: "admin",
    execute: async (sock, msg) => {
        const group = msg.key.remoteJid;
        if (!group?.endsWith("@g.us")) {
            return sock.sendMessage(group, { text: "This command only works in groups." });
        }

        try {
            const [metadata] = await Promise.all([sock.groupMetadata(group)]);
            const participants = metadata.participants || [];
            const admins = participants.filter(member => Boolean(member.admin)).length;
            const board = activity.leaderboard(group);
            const active24h = Object.values(activity.getGroup(group)).filter(item =>
                item && Number(item.last) >= Date.now() - 24 * 60 * 60 * 1000
            ).length;
            const warningList = warns.list(group).filter(item => Number(item.warns) > 0);
            const mod = moderation.summary(group, Date.now() - 24 * 60 * 60 * 1000);
            const config = settings.get(group);
            const enabled = [
                config.antilink, config.antispam, config.antigm,
                config.welcome, config.goodbye, Number(config.slowmode) > 0,
                config.lock_image, config.lock_video, config.lock_sticker,
                config.lock_audio, config.lock_document, config.lock_poll
            ].filter(Boolean).length;

            const top = board.slice(0, 3).map(([user, data], index) =>
                `${index + 1}. @${user.split("@")[0]} · ${data.messages} messages`
            );
            const topMentions = board.slice(0, 3).map(([user]) => {
                const member = participants.find(item =>
                    identity.normalize(item.id || item.jid) === user
                );
                return member?.id || member?.jid;
            }).filter(Boolean);

            const lines = [
                `GROUP REPORT · ${metadata.subject || "Unnamed group"}`,
                "",
                `Members: ${participants.length}`,
                `Admins: ${admins}`,
                `Members active in the last 24h: ${active24h}`,
                `Members with warnings: ${warningList.length}`,
                `Enabled group protections and automations: ${enabled}`,
                "",
                "MODERATION · LAST 24 HOURS",
                `Recorded events: ${mod.total}`,
                ...Object.entries(mod.byType).map(([type, count]) => `• ${type}: ${count}`),
                "",
                "MOST ACTIVE MEMBERS",
                ...(top.length ? top : ["No activity recorded yet."]),
                "",
                "Use .modlog to inspect recent events."
            ];

            return sock.sendMessage(group, { text: lines.join("\n"), mentions: topMentions });
        } catch (error) {
            console.error("[GROUP REPORT] Failed:", error.message);
            return sock.sendMessage(group, { text: "Could not build the group report. Check the bot's group permissions and try again." });
        }
    }
};
