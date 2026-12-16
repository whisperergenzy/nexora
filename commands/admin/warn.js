const warns = require("../../lib/warns");
const mute = require("../../lib/mute");
const identity = require("../../lib/identity");
const settings = require("../../lib/settings");
const audit = require("../../lib/groupModeration");
const { t } = require("../../lib/lang");

module.exports = {
    name: "warn",
    description: "Warn a group member",
    category: "admin",
    permission: "admin",
    execute: async (sock, msg) => {
        const jid = msg.key.remoteJid;
        if (!jid?.endsWith("@g.us")) {
            return sock.sendMessage(jid, { text: t(jid, "admin.only_groups") });
        }

        const context = msg.message?.extendedTextMessage?.contextInfo;
        const mention = context?.mentionedJid?.[0] || context?.participant;
        if (!mention) {
            return sock.sendMessage(jid, { text: t(jid, "admin.warn_usage") });
        }

        const target = identity.normalize(mention);
        const actor = identity.getSender(msg);
        const warnLimit = Math.max(1, Number(settings.get(jid).warn_limit) || 3);
        const count = warns.add(jid, target, mention);

        if (count >= warnLimit) {
            await sock.sendMessage(jid, {
                text: `👢 @${target.split("@")[0]} ${t(jid, "admin.warn_kick")}\n\n${t(jid, "admin.warnings_count")} ${count}/${warnLimit}`,
                mentions: [mention]
            });
            try {
                await sock.groupParticipantsUpdate(jid, [mention], "remove");
                try { audit.record(jid, { type: "warning.remove", actor, target: mention, reason: "Warning limit reached", details: `${count}/${warnLimit}` }); }
                catch (error) { console.error("[WARN] Audit write failed:", error.message); }
                warns.reset(jid, target);
            } catch (error) {
                console.error("[WARN] Removal after warning limit failed:", error.message);
                return sock.sendMessage(jid, { text: t(jid, "admin.warn_kick_failed") });
            }
            return;
        }

        try { audit.record(jid, { type: "warning.issued", actor, target: mention, reason: "Manual group warning", details: `${count}/${warnLimit}` }); }
        catch (error) { console.error("[WARN] Audit write failed:", error.message); }

        await sock.sendMessage(jid, {
            text: `${t(jid, "admin.warn_issued")}\n\n${t(jid, "admin.warnings_user")} @${target.split("@")[0]}\n${t(jid, "admin.warnings_count")} ${count}/${warnLimit}`,
            mentions: [mention]
        });

        if (count === 3 && warnLimit > 3) {
            mute.mute(jid, target, 30 * 60 * 1000);
            try { audit.record(jid, { type: "warning.auto_mute", actor, target: mention, reason: "Three warnings reached", details: "30 minutes" }); }
            catch (error) { console.error("[WARN] Audit write failed:", error.message); }
            await sock.sendMessage(jid, {
                text: `🔇 @${target.split("@")[0]} ${t(jid, "admin.warn_auto_muted")}`,
                mentions: [mention]
            });
        }
    }
};
