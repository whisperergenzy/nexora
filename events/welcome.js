const { t } = require("../lib/lang");
const settings = require("../lib/settings");
const audit = require("../lib/groupModeration");

module.exports = {
    name: "welcome",
    trigger: "group-participants.update",
    execute: async (sock, update) => {
        if (update.action !== "add") return;
        const group = update.id;
        const groupSettings = settings.get(group);

        for (const participant of update.participants || []) {
            const user = typeof participant === "string"
                ? participant
                : participant.id || participant.jid;
            if (!user) continue;
            try { audit.record(group, { type: "member.join", target: user, reason: "Participant added to group" }); }
            catch (error) { console.error("[GROUP AUDIT] Join event could not be recorded:", error.message); }
        }

        if (!groupSettings.welcome) return;
        try {
            const metadata = await sock.groupMetadata(group);
            for (const participant of update.participants || []) {
                const user = typeof participant === "string"
                    ? participant
                    : participant.id || participant.jid;
                if (!user) continue;
                const message = (groupSettings.welcome_message ||
                    t(group, "event.welcome_default"))
                    .replace(/{user}/g, `@${user.split("@")[0]}`)
                    .replace(/{group}/g, metadata.subject || t(group, "event.the_group"));
                await sock.sendMessage(group, { text: message, mentions: [user] });
            }
        } catch (error) {
            console.error("[WELCOME] Could not send group welcome:", error.message);
        }
    }
};
