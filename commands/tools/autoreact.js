const { t } = require("../../lib/lang");
const settings = require("../../lib/settings");

module.exports = {
    name: "autoreact",
    aliases: ["ar"],
    description: "Automatically react to messages",
    category: "tools",
    permission: "bot-owner",
    usage: ".autoreact on\\n.autoreact off\\n.autoreact status",

    execute: async (sock, msg, args) => {
        const jid = msg.key.remoteJid;
        const option = (args[0] || "").toLowerCase();

        if (!jid) return;

        if (!["on", "off", "status"].includes(option)) {
            return sock.sendMessage(jid, {
                text: t(jid, "tools.autoreact_usage")
            });
        }

        const enabled = !!settings.get(jid).autoreact;

        if (option === "status") {
            return sock.sendMessage(jid, {
                text: t(
                    jid,
                    enabled
                        ? "tools.autoreact_status_on"
                        : "tools.autoreact_status_off"
                )
            });
        }

        const value = option === "on";

        settings.set(jid, "autoreact", value);

        return sock.sendMessage(jid, {
            text: t(
                jid,
                value
                    ? "tools.autoreact_enabled"
                    : "tools.autoreact_disabled"
            )
        });
    }
};
