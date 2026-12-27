const warns = require("../../lib/warns");
const warnings = require("../../lib/warning-system");
const { t } = require("../../lib/lang");

module.exports = {
    name: "warnings",
    description: "Check a user's warnings",
    category: "admin",
    permission: "admin",
    usage: ".warnings @user",
    execute: async (sock, msg) => {
        const jid = msg.key.remoteJid;
        if (!jid?.endsWith("@g.us")) {
            return sock.sendMessage(jid, { text: t(jid, "admin.only_groups") });
        }

        const context = msg.message?.extendedTextMessage?.contextInfo;
        const target = context?.mentionedJid?.[0] || context?.participant;
        if (!target) {
            return sock.sendMessage(jid, { text: t(jid, "admin.warnings_usage") });
        }

        const { ids } = await warnings.findMember(sock, jid, target);
        const count = warns.get(jid, ids);
        const limit = warnings.limitFor(jid);
        return sock.sendMessage(jid, {
            text: `${t(jid, "admin.warnings_title")}\n\n${t(jid, "admin.warnings_user")} @${target.split("@")[0]}\n${t(jid, "admin.warnings_count")} ${count}/${limit}`,
            mentions: [target]
        });
    }
};
