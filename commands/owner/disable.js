const { t } = require("../../lib/lang");
const toggle = require("../../lib/command-toggle");

module.exports = {
    name: "disable",
    description: "Disable a command until it is enabled again",
    category: "owner",
    permission: "owner",
    usage: ".disable <command> or .disable list",

    execute: async (sock, msg, args) => {
        const jid = msg.key.remoteJid;
        const input = String(args[0] || "").trim();
        const reply = text => sock.sendMessage(jid, { text });

        if (!input) {
            return reply(t(jid, "owner.disable_usage"));
        }

        if (input.toLowerCase() === "list") {
            const disabled = toggle.list();
            if (!disabled.length) {
                return reply(t(jid, "owner.disable_none"));
            }
            return reply(t(jid, "owner.disable_list")
                .replace("{commands}", disabled.map(name => `• .${name}`).join("\n")));
        }

        const name = toggle.resolveName(input);
        if (!name) {
            return reply(t(jid, "owner.disable_unknown").replace("{command}", input));
        }

        if (toggle.isProtected(name)) {
            return reply(t(jid, "owner.disable_protected").replace("{command}", name));
        }

        const changed = toggle.setDisabled(name, true);
        return reply(t(jid, changed ? "owner.disable_done" : "owner.disable_already")
            .replaceAll("{command}", name));
    }
};
