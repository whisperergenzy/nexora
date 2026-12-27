const { t } = require("../../lib/lang");
const settings = require("../../lib/settings");
const warns = require("../../lib/warns");

module.exports = {

    name: "warnlimit",

    description: "Set the maximum warnings before a member is removed",

    category: "admin",

    permission: "admin",

    execute: async (sock, msg, args) => {

        const jid = msg.key.remoteJid;

        if (!jid.endsWith("@g.us")) {
            return sock.sendMessage(jid, {
                text: t(jid, "admin.only_groups")
            });
        }

        /*
         * Support both:
         *
         * .warnlimit 3
         * .warnlimit=3
         */
        let value = args.join(" ").trim();

        if (value.startsWith("=")) {
            value = value.slice(1).trim();
        }

        const limit = parseInt(value, 10);

        if (!Number.isInteger(limit) || limit < 1) {
            return sock.sendMessage(jid, {
                text:
                    t(jid, "admin.warnlimit_usage")
            });
        }

        settings.set(
            jid,
            "warn_limit",
            limit
        );

        // Nobody is removed here; these members go at their next warning.
        const over = warns.list(jid).filter(member => member.jid && member.warns >= limit);
        let text = t(jid, "admin.warnlimit_set").replaceAll("{limit}", limit);
        if (over.length) {
            text += `\n\n${t(jid, "admin.warnlimit_over")}\n` + over
                .map(member => `• @${member.jid.split("@")[0]} - ${member.warns}/${limit}`)
                .join("\n");
        }

        await sock.sendMessage(jid, { text, mentions: over.map(member => member.jid) });

    }

};
