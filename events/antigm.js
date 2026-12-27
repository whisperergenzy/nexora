const settings = require("../lib/settings");
const { t } = require("../lib/lang");
const identity = require("../lib/identity");
const audit = require("../lib/groupModeration");
const warns = require("../lib/warns");
const warnings = require("../lib/warning-system");

const recent = new Map();
const COOLDOWN_MS = 10000;

module.exports = {
    name: "antigm",
    trigger: "messages.upsert",
    execute: async (sock, msg) => {
        try {
            if (!msg?.message || msg.key?.fromMe) return;
            const jid = msg.key?.remoteJid;
            if (!jid?.endsWith("@g.us")) return;

            const mention = msg.message.groupStatusMentionMessage;
            if (!mention) return;
            const config = settings.get(jid);
            if (config.antigm !== true) return;

            const sender = identity.getSender(msg);
            if (!sender) return;

            const messageId = msg.key?.id || "";
            const cacheKey = `${jid}:${messageId}`;
            if (messageId && recent.has(cacheKey)) return;
            if (messageId) {
                recent.set(cacheKey, Date.now());
                setTimeout(() => recent.delete(cacheKey), COOLDOWN_MS).unref?.();
            }

            const metadata = await sock.groupMetadata(jid);
            const normalize = value => identity.normalize(value || "");
            const member = (metadata.participants || []).find(participant =>
                [participant.id, participant.jid, participant.lid]
                    .filter(Boolean).map(normalize).includes(normalize(sender))
            );
            if (!member) return;

            const botIds = [sock.user?.id, sock.user?.lid, global.sock?.user?.id, global.sock?.user?.lid]
                .filter(Boolean).map(normalize).filter(Boolean);
            const botMember = (metadata.participants || []).find(participant =>
                [participant.id, participant.jid, participant.lid]
                    .filter(Boolean).map(normalize).some(id => botIds.includes(id))
            );
            const mentionJid = msg.key.participant || member.id || member.jid || sender;
            const target = member.id || member.jid || sender;
            const actor = sender;
            const action = config.antigm_action || "warn";
            const record = (type, reason, details) => {
                try { audit.record(jid, { type, actor, target, reason, details }); }
                catch (error) { console.error("[ANTIGM] Audit write failed:", error.message); }
            };

            if (action === "delete") {
                await sock.sendMessage(jid, { delete: msg.key });
                record("antigm.delete", "Group Status mention detected");
                await sock.sendMessage(jid, {
                    text: t(jid, "admin.antigm_deleted").replace("{{number}}", sender.split("@")[0]),
                    mentions: [mentionJid]
                });
                return;
            }

            if (member.admin) {
                await sock.sendMessage(jid, { text: t(jid, "admin.antigm_admin_target") });
                return;
            }
            if (!botMember?.admin) {
                await sock.sendMessage(jid, { text: t(jid, "admin.antigm_bot_not_admin") });
                return;
            }

            if (action === "kick") {
                await sock.sendMessage(jid, { delete: msg.key });
                try {
                    await sock.groupParticipantsUpdate(jid, [target], "remove");
                    record("antigm.remove", "Group Status mention detected");
                    await sock.sendMessage(jid, {
                        text: t(jid, "admin.antigm_kicked").replace("{{number}}", sender.split("@")[0]),
                        mentions: [mentionJid]
                    });
                } catch (error) {
                    record("antigm.remove_failed", "Group Status mention detected", error.message);
                    throw error;
                }
                return;
            }

            const result = await warnings.issue(sock, jid, target, { metadata, messageId: msg.key.id });
            if (!result) return;
            const { count, limit: warnLimit } = result;
            if (count >= warnLimit) {
                await sock.sendMessage(jid, {
                    text: t(jid, "admin.antigm_limit").replace("{user}", `@${sender.split("@")[0]}`).replace("{count}", `${count}/${warnLimit}`),
                    mentions: [mentionJid]
                });
                try {
                    await sock.groupParticipantsUpdate(jid, [target], "remove");
                    record("antigm.warning_remove", "Warning limit reached", `${count}/${warnLimit}`);
                    warns.reset(jid, result.ids);
                } catch (error) {
                    record("antigm.warning_remove_failed", "Warning limit reached", error.message);
                    throw error;
                }
                return;
            }

            record("antigm.warn", "Group Status mention detected", `${count}/${warnLimit} warnings`);
            await sock.sendMessage(jid, {
                text: `${t(jid, "admin.antigm_warning").replace("{{number}}", sender.split("@")[0])}\n${warnings.summary(jid, result)}`,
                mentions: [mentionJid]
            });
        } catch (error) {
            console.error("[ANTIGM] Moderation error:", error?.message || error);
        }
    }
};
