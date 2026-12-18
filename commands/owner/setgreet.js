const settings = require("../../lib/settings");
const identity = require("../../lib/identity");
const greet = require("../../lib/greet");
const { t } = require("../../lib/lang");

const MAX_LENGTH = 1000;

// Mark contacts the bot already talks to as "already seen" (never greeted).
function seedExistingContacts(sock, strict) {
    const exclude = [identity.getBotOwner(), sock.user?.id, sock.user?.lid]
        .filter(Boolean)
        .map(identity.normalize);
    return greet.seedFromSessions({ strict, exclude });
}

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

        // .setgreet seed [strict]
        if (args[0].toLowerCase() === "seed" && args.length <= 2 && (!args[1] || args[1].toLowerCase() === "strict")) {
            const count = seedExistingContacts(sock, args[1] !== undefined);
            if (count > 0) settings.set("global", "greet_seeded", true);
            return sock.sendMessage(jid, {
                text: count > 0
                    ? t("owner.setgreet_seeded").replaceAll("{count}", String(count))
                    : t("owner.setgreet_seed_none")
            });
        }

        // .setgreet reset [number]: undo seeding / forget contacts so they count as new again
        // Numbers may be typed with spaces or dashes, so check everything after "reset".
        const resetTarget = args.slice(1).join(" ");
        if (
            args[0].toLowerCase() === "reset" &&
            (args.length === 1 || /^\+?[\d\s-]{5,}$/.test(resetTarget))
        ) {
            if (args.length > 1) {
                const number = resetTarget.replace(/\D/g, "");
                greet.remove(greet.idsFor(number));
                return sock.sendMessage(jid, {
                    text: t("owner.setgreet_reset_one").replaceAll("{number}", number)
                });
            }
            const count = greet.clear();
            // The owner undid the seeding on purpose, so .setgreet on must not redo it.
            settings.set("global", "greet_seeded", true);
            return sock.sendMessage(jid, {
                text: t("owner.setgreet_reset_all").replaceAll("{count}", String(count))
            });
        }

        if (option === "on") {
            if (!config.greet_message) {
                return sock.sendMessage(jid, { text: t("owner.setgreet_no_message") });
            }
            settings.set("global", "greet_enabled", true);

            // The first time greetings are turned on, mark existing contacts as seen
            // so people who already chat with you do not get a "new chat" greeting.
            let note = "";
            if (!config.greet_seeded) {
                const count = seedExistingContacts(sock, false);
                if (count > 0) {
                    settings.set("global", "greet_seeded", true);
                    note = "\n" + t("owner.setgreet_seeded").replaceAll("{count}", String(count));
                }
            }
            return sock.sendMessage(jid, { text: t("owner.setgreet_enabled") + note });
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
