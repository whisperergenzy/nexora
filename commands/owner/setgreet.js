const settings = require("../../lib/settings");
const { t } = require("../../lib/lang");

const MAX_LENGTH = 1000;

module.exports = {
    name: "setgreet",
    description: "Set an automatic greeting for new chats",
    category: "owner",
    permission: "owner",
    usage: ".setgreet on/off/status or .setgreet <message>",

    execute: async (sock, msg, args) => {
        const jid = msg.key.remoteJid;
        const config = settings.get("global");
        const option = args.length === 1 ? args[0].toLowerCase() : "";

        if (!args.length) {
            return sock.sendMessage(jid, { text: t("owner.setgreet_usage") });
        }

        if (option === "status") {
            return sock.sendMessage(jid, {
                text: t("owner.setgreet_status")
                    .replaceAll("{state}", config.greet_enabled ? t("owner.setgreet_state_on") : t("owner.setgreet_state_off"))
                    .replaceAll("{message}", config.greet_message || t("owner.setgreet_none"))
            });
        }

        if (option === "on") {
            if (!config.greet_message) {
                return sock.sendMessage(jid, { text: t("owner.setgreet_no_message") });
            }
            settings.set("global", "greet_enabled", true);
            return sock.sendMessage(jid, { text: t("owner.setgreet_enabled") });
        }

        if (option === "off") {
            settings.set("global", "greet_enabled", false);
            return sock.sendMessage(jid, { text: t("owner.setgreet_disabled") });
        }

        // The handler splits arguments on whitespace, which would flatten
        // line breaks, so take the message from the raw text instead.
        const raw =
            msg.message?.conversation ||
            msg.message?.extendedTextMessage?.text ||
            "";
        const prefix = config.prefix || ".";
        let text = raw.trim();
        if (text.startsWith(prefix)) text = text.slice(prefix.length).trimStart();
        text = text.replace(/^[^\s=]+[=\s]*/, "").trim() || args.join(" ");

        if (text.length > MAX_LENGTH) {
            return sock.sendMessage(jid, {
                text: t("owner.setgreet_too_long").replaceAll("{max}", String(MAX_LENGTH))
            });
        }

        settings.set("global", "greet_message", text);

        return sock.sendMessage(jid, {
            text: config.greet_enabled
                ? t("owner.setgreet_saved")
                : t("owner.setgreet_saved") + "\n" + t("owner.setgreet_saved_off_hint")
        });
    }
};
