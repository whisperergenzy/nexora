const warns = require("../../lib/warns");
const identity = require("../../lib/identity");
const settings = require("../../lib/settings");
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

        const count = warns.get(jid, identity.normalize(target));
        const limit = Math.max(1, Number(settings.get(jid).warn_limit) || 3);
        return sock.sendMessage(jid, {
            text: `${t(jid, "admin.warnings_title")}\n\n${t(jid, "admin.warnings_user")} @${target.split("@")[0]}\n${t(jid, "admin.warnings_count")} ${count}/${limit}`,
            mentions: [target]
        });
    }
};
