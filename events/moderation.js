const settings = require("../lib/settings");
const { t } = require("../lib/lang");
const identity = require("../lib/identity");
const audit = require("../lib/groupModeration");
const slowmode = require("../lib/slowmode");
const mute = require("../lib/mute");

module.exports = {
    name: "moderation",
    trigger: "messages.upsert",
    execute: async (sock, msg) => {
        if (!msg?.message || msg.key?.fromMe) return;
        const jid = msg.key?.remoteJid;
        if (!jid?.endsWith("@g.us")) return;

        const groupSettings = settings.get(jid);

        const lockedTypes = {
            sticker: msg.message.stickerMessage,
            image: msg.message.imageMessage,
            video: msg.message.videoMessage,
            audio: msg.message.audioMessage,
            document: msg.message.documentMessage,
            poll: msg.message.pollCreationMessage
        };
        const locked = Object.keys(lockedTypes).find(type =>
            lockedTypes[type] && groupSettings["lock_" + type]
        ) || null;

        const sender = identity.getSender(msg);
        if (!sender) return;

        // Reactions and delete notices are not chat messages.
        const muted = !msg.message.reactionMessage && !msg.message.protocolMessage &&
            !identity.isCreator(msg) && !identity.isBotOwner(msg) && !identity.isSudo(msg) &&
            [sender, msg.key.participant, msg.key.participantAlt]
                .filter(Boolean).some(id => mute.isMuted(jid, identity.normalize(id)));

        let member;
        let metadata;
        if ((Number(groupSettings.slowmode) > 0) || locked || muted) {
            try {
                metadata = await sock.groupMetadata(jid);
                member = (metadata.participants || []).find(participant =>
                    identity.normalize(participant.id || participant.jid || "") === sender
                );
            } catch (error) {
                console.error("[MODERATION] Could not verify sender role:", error.message);
                return;
            }
        }
        if (member?.admin) return;

        // Muted members' messages are removed without a notice for each one.
        if (muted && slowmode.botIsAdmin(sock, metadata)) {
            await sock.sendMessage(jid, { delete: msg.key });
            try {
                audit.record(jid, {
                    type: "mute.delete",
                    actor: sender,
                    target: msg.key.participant || sender,
                    reason: "Message from a muted member"
                });
            } catch (error) {
                console.error("[MODERATION] Audit write failed:", error.message);
            }
            return;
        }

        const delay = Math.max(0, Number(groupSettings.slowmode) || 0);
        // Without admin rights the bot cannot delete, so it stays quiet.
        if (delay > 0 && slowmode.botIsAdmin(sock, metadata)) {
            const { allowed, notify, remaining } = slowmode.check(jid, sender, delay);
            if (!allowed) {
                await sock.sendMessage(jid, { delete: msg.key });
                try {
                    audit.record(jid, {
                        type: "slowmode.delete",
                        actor: sender,
                        target: msg.key.participant || sender,
                        reason: "Message sent before slow-mode cooldown elapsed",
                        details: `${remaining}s remaining`
                    });
                } catch (error) {
                    console.error("[MODERATION] Audit write failed:", error.message);
                }

                if (!notify) return;

                const mentionJid = msg.key.participant || sender;
                const contact = sock.contacts?.[mentionJid] || {};
                const name = contact.name || contact.notify || contact.verifiedName ||
                    mentionJid.split("@")[0];
                return sock.sendMessage(jid, {
                    text: `🐢 ${t(jid, "admin.slowmode_trigger_prefix")} @${name}!\n\n😂 ${t(jid, "admin.slowmode_trigger_msg1")} ${slowmode.format(delay)}.\n${t(jid, "admin.slowmode_trigger_msg2")} ${slowmode.format(remaining)}.`,
                    mentions: [mentionJid]
                });
            }
        }

        if (!locked) return;
        await sock.sendMessage(jid, { delete: msg.key });
        try {
            audit.record(jid, {
                type: "media-lock.delete",
                actor: sender,
                target: msg.key.participant || sender,
                reason: `${locked} messages are locked in this group`
            });
        } catch (error) {
            console.error("[MODERATION] Audit write failed:", error.message);
        }
        await sock.sendMessage(jid, {
            text: t(jid, "message_type_locked").replace("{type}", locked)
        });
    }
};
