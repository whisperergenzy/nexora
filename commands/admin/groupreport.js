const { t } = require("../../lib/lang");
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
            return sock.sendMessage(group, { text: t(group, "group_only") });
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
                `${index + 1}. @${user.split("@")[0]} · ${data.messages} ${t(group, "admin.report_messages")}`
            );
            const topMentions = board.slice(0, 3).map(([user]) => {
                const member = participants.find(item =>
                    identity.normalize(item.id || item.jid) === user
                );
                return member?.id || member?.jid;
            }).filter(Boolean);

            const lines = [
                `${t(group, "admin.report_title")} · ${metadata.subject || t(group, "unnamed_group")}`,
                "",
                `${t(group, "admin.report_members")}: ${participants.length}`,
                `${t(group, "admin.report_admins")}: ${admins}`,
                `${t(group, "admin.report_active")}: ${active24h}`,
                `${t(group, "admin.report_warned")}: ${warningList.length}`,
                `${t(group, "admin.report_enabled")}: ${enabled}`,
                "",
                t(group, "admin.report_moderation"),
                `${t(group, "admin.report_events")}: ${mod.total}`,
                ...Object.entries(mod.byType).map(([type, count]) => `• ${type}: ${count}`),
                "",
                t(group, "admin.report_top"),
                ...(top.length ? top : [t(group, "admin.report_no_activity")]),
                "",
                t(group, "admin.report_hint")
            ];

            return sock.sendMessage(group, { text: lines.join("\n"), mentions: topMentions });
        } catch (error) {
            console.error("[GROUP REPORT] Failed:", error.message);
            return sock.sendMessage(group, { text: t(group, "admin.report_failed") });
        }
    }
};
