const settings = require("../lib/settings");
const { t } = require("../lib/lang");
const identity = require("../lib/identity");
const audit = require("../lib/groupModeration");

module.exports = {
    name: "moderation",
    trigger: "messages.upsert",
    execute: async (sock, msg) => {
        if (!msg?.message || msg.key?.fromMe) return;
        const jid = msg.key?.remoteJid;
        if (!jid?.endsWith("@g.us")) return;

        const groupSettings = settings.get(jid);
        global.slowmode = global.slowmode || {};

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

        let member;
        if ((Number(groupSettings.slowmode) > 0) || locked) {
            try {
                const metadata = await sock.groupMetadata(jid);
                member = (metadata.participants || []).find(participant =>
                    identity.normalize(participant.id || participant.jid || "") === sender
                );
            } catch (error) {
                console.error("[MODERATION] Could not verify sender role:", error.message);
                return;
            }
        }
        if (member?.admin) return;

        const delay = Math.max(0, Number(groupSettings.slowmode) || 0);
        if (delay > 0) {
            const now = Date.now();
            const key = jid + ":" + sender;
            const last = global.slowmode[key] || 0;
            if (now - last < delay * 1000) {
                const remaining = Math.ceil((delay * 1000 - (now - last)) / 1000);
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

                const mentionJid = msg.key.participant || sender;
                const contact = sock.contacts?.[mentionJid] || {};
                const name = contact.name || contact.notify || contact.verifiedName ||
                    mentionJid.split("@")[0];
                return sock.sendMessage(jid, {
                    text: `🐢 ${t(jid, "admin.slowmode_trigger_prefix")} @${name}!\n\n😂 ${t(jid, "admin.slowmode_trigger_msg1")} ${delay}s.\n${t(jid, "admin.slowmode_trigger_msg2")} ${remaining}s.`,
                    mentions: [mentionJid]
                });
            }
            global.slowmode[key] = now;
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
