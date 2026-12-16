const activity = require("../../lib/activity");
const identity = require("../../lib/identity");
const { t } = require("../../lib/lang");

module.exports = {
    name: "leaderboard",
    description: "Show the most active group members",
    category: "group",
    permission: "admin",
    execute: async (sock, msg) => {
        const jid = msg.key.remoteJid;
        if (!jid?.endsWith("@g.us")) {
            return sock.sendMessage(jid, { text: t(jid, "admin.only_groups") });
        }

        const board = activity.leaderboard(jid);
        const metadata = await sock.groupMetadata(jid);
        if (!board.length) {
            return sock.sendMessage(jid, { text: t(jid, "group.leaderboard_empty") });
        }

        const top = board.slice(0, 10);
        const totalMessages = board.reduce((sum, [, data]) => sum + data.messages, 0);
        let text = `${t(jid, "group.leaderboard_title")}\n\n${t(jid, "group.leaderboard_subtitle").replace("{count}", top.length)}\n\n`;
        const mentions = [];

        top.forEach(([user, data], index) => {
            const member = metadata.participants.find(participant =>
                identity.normalize(participant.id || participant.jid) === user
            );
            if (member) mentions.push(member.id || member.jid);
            const medal = index === 0 ? "🥇" : index === 1 ? "🥈" : index === 2 ? "🥉" : `${index + 1}.`;
            const percent = totalMessages ? ((data.messages / totalMessages) * 100).toFixed(1) : "0.0";
            text += `${medal} @${user.split("@")[0]} — ${t(jid, "group.leaderboard_messages")
                .replace("{count}", data.messages)
                .replace("{percent}", percent)}\n`;
        });

        text += `\n${t(jid, "group.leaderboard_footer")}`;
        return sock.sendMessage(jid, { text, mentions });
    }
};
