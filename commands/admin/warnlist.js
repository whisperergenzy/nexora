const warns = require("../../lib/warns");
const settings = require("../../lib/settings");
const { t } = require("../../lib/lang");

module.exports = {
    name: "warnlist",
    description: "Show all warned users",
    category: "admin",
    permission: "admin",
    execute: async (sock, msg) => {
        const jid = msg.key.remoteJid;
        if (!jid?.endsWith("@g.us")) {
            return sock.sendMessage(jid, { text: t(jid, "admin.only_groups") });
        }

        const limit = Math.max(1, Number(settings.get(jid).warn_limit) || 3);
        const list = warns.list(jid).filter(member => Number(member.warns) > 0);
        if (!list.length) {
            return sock.sendMessage(jid, { text: t(jid, "admin.warnlist_empty") });
        }

        const lines = list.map(member =>
            `• @${String(member.jid || member.user).split("@")[0]} - ${member.warns}/${limit}`
        );
        return sock.sendMessage(jid, {
            text: `${t(jid, "admin.warnlist_title")}\n\n${lines.join("\n")}`,
            mentions: list.map(member => member.jid).filter(Boolean)
        });
    }
};
