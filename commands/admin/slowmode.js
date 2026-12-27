const settings = require("../../lib/settings");
const slowmode = require("../../lib/slowmode");
const { t } = require("../../lib/lang");

module.exports = {
    name: "slowmode",
    description: "Set group slowmode",
    category: "admin",
    permission: "admin",
    usage: ".slowmode 30s/5m/1h/off",

    execute: async (sock, msg, args) => {
        const jid = msg.key.remoteJid;
        const reply = text => sock.sendMessage(jid, { text });

        if (!jid.endsWith("@g.us")) {
            return reply(t(jid, "admin.only_groups"));
        }

        const option = args[0]?.toLowerCase();

        if (!option) {
            const delay = Number(settings.get(jid).slowmode) || 0;
            const status = delay > 0
                ? t(jid, "admin.slowmode_status_on").replace("{delay}", slowmode.format(delay))
                : t(jid, "admin.slowmode_status_off");
            return reply(`${status}\n\n${t(jid, "admin.slowmode_usage")}`);
        }

        if (option === "off") {
            settings.set(jid, "slowmode", 0);
            slowmode.clear(jid);
            return reply(t(jid, "admin.slowmode_disabled"));
        }

        const seconds = slowmode.parse(option);
        if (!seconds) {
            return reply(t(jid, "admin.slowmode_usage"));
        }

        let metadata;
        try {
            metadata = await sock.groupMetadata(jid);
        } catch (error) {
            console.error("[SLOWMODE] Could not verify bot role:", error.message);
            return reply(t(jid, "admin.slowmode_check_failed"));
        }
        if (!slowmode.botIsAdmin(sock, metadata)) {
            return reply(t(jid, "admin.slowmode_bot_not_admin"));
        }

        settings.set(jid, "slowmode", seconds);
        slowmode.clear(jid);

        await reply(`${t(jid, "admin.slowmode_enabled_prefix")} ${slowmode.format(seconds)}\n\n${t(jid, "admin.slowmode_wait")}`);
    }
};
