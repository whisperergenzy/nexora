const { t } = require("../lib/lang");
module.exports = {
    name: "antilink",
    trigger: "messages.upsert",
    execute: async (sock, msg) => {
        if (!msg?.message || msg.key?.fromMe) return;
        const jid = msg.key?.remoteJid;
        if (!jid?.endsWith("@g.us")) return;

        const settingsLib = require("../lib/settings");
        const identity = require("../lib/identity");
        const audit = require("../lib/groupModeration");
        const groupSettings = settingsLib.get(jid);
        if (!groupSettings.antilink) return;

        // Anything but "kick" (including the retired "warn") only deletes.
        const action = groupSettings.antilink_action === "kick" ? "kick" : "delete";
        try {
            const metadata = await sock.groupMetadata(jid);
            const botId = sock.user?.id?.split(":")[0];
            const bot = (metadata.participants || []).find(participant =>
                [participant.id, participant.jid, participant.participant, participant.phoneNumber]
                    .filter(Boolean).some(id => String(id).includes(botId))
            );
            if (!bot?.admin) {
                settingsLib.set(jid, "antilink", false);
                console.log("[ANTILINK] Disabled because the bot is no longer a group admin:", jid);
                return;
            }

            const text = msg.message.conversation ||
                msg.message.extendedTextMessage?.text ||
                msg.message.imageMessage?.caption ||
                msg.message.videoMessage?.caption ||
                "";
            if (!/(https?:\/\/|www\.|chat\.whatsapp\.com)/i.test(text)) return;

            const sender = msg.key.participant || msg.key.participantAlt;
            if (!sender) return;

            const normalizeId = (value = "") => String(value).trim()
                .replace("@s.whatsapp.net", "")
                .replace("@lid", "")
                .replace(/:\d+$/, "");
            const normalizedSender = normalizeId(sender);
            const member = (metadata.participants || []).find(participant =>
                [participant.id, participant.jid, participant.participant,
                    participant.participantAlt, participant.phoneNumber]
                    .filter(Boolean).map(normalizeId).includes(normalizedSender)
            );
            if (member?.admin || identity.isBotOwner(msg) ||
                identity.isCreator(msg) || identity.isSudo(msg)) return;

            const target = member?.id || member?.jid || member?.participant || sender;
            await sock.sendMessage(jid, { delete: msg.key });

            const record = (type, reason, details) => {
                try { audit.record(jid, { type, actor: sender, target, reason, details }); }
                catch (error) { console.error("[ANTILINK] Audit write failed:", error.message); }
            };

            if (action === "kick") {
                try {
                    await sock.groupParticipantsUpdate(jid, [target], "remove");
                    record("antilink.remove", "Link detected");
                    await sock.sendMessage(jid, {
                        text: t(jid, "admin.antilink_removed").replace("{user}", `@${normalizeId(target)}`),
                        mentions: [target]
                    });
                } catch (error) {
                    record("antilink.remove_failed", "Link detected", error.message);
                    console.error("[ANTILINK] Removal failed:", error.message);
                }
                return;
            }

            record("antilink.delete", "Link detected");
            await sock.sendMessage(jid, {
                text: t(jid, "admin.antilink_blocked").replace("{user}", `@${normalizeId(target)}`),
                mentions: [target]
            });
        } catch (error) {
            console.error("[ANTILINK] Moderation error:", error.message || error);
        }
    }
};
