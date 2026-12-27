const warns = require("../../lib/warns");
const { LIMIT } = require("../../lib/warning-system");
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

        const list = warns.list(jid).filter(member => Number(member.warns) > 0);
        if (!list.length) {
            return sock.sendMessage(jid, { text: t(jid, "admin.warnlist_empty") });
        }

        const lines = list.map(member =>
            `• @${String(member.jid || member.user).split("@")[0]} - ${member.warns}/${LIMIT}`
        );
        return sock.sendMessage(jid, {
            text: `${t(jid, "admin.warnlist_title")}\n\n${lines.join("\n")}`,
            mentions: list.map(member => member.jid).filter(Boolean)
        });
    }
};
