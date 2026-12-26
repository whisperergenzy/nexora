const { t } = require("../../lib/lang");
const restart = require("../../lib/restart");

module.exports = {
    name: "restart",
    description: "Restart the bot",
    category: "owner",
    permission: "owner",
    usage: ".restart",

    execute: async (sock, msg) => {
        const jid = msg.key.remoteJid;

        if (restart.alreadyHandled(msg.key.id)) return;

        if (!restart.isAvailable()) {
            return sock.sendMessage(jid, {
                text: t(jid, "owner.restart_unavailable")
            });
        }

        await sock.sendMessage(jid, {
            text: t(jid, "owner.restart_started")
        });

        restart.request(jid, msg.key.id);
    }
};
