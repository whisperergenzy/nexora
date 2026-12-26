const { t } = require("../../lib/lang");
const toggle = require("../../lib/command-toggle");

module.exports = {
    name: "enable",
    description: "Enable a disabled command",
    category: "owner",
    permission: "owner",
    usage: ".enable <command>",

    execute: async (sock, msg, args) => {
        const jid = msg.key.remoteJid;
        const input = String(args[0] || "").trim();
        const reply = text => sock.sendMessage(jid, { text });

        if (!input) {
            return reply(t(jid, "owner.enable_usage"));
        }

        // A stored name can still be enabled if its command file was removed.
        const name = toggle.resolveName(input) ||
            toggle.list().find(item => item === input.toLowerCase().replace(/^\./, ""));

        if (!name) {
            return reply(t(jid, "owner.disable_unknown").replace("{command}", input));
        }

        const changed = toggle.setDisabled(name, false);
        return reply(t(jid, changed ? "owner.enable_done" : "owner.enable_already")
            .replaceAll("{command}", name));
    }
};
