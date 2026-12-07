const identity = require("../lib/identity");
const { t } = require("../lib/lang");
const settings = require("../lib/settings");
const audit = require("../lib/groupModeration");

module.exports = {
    name: "antispam",
    trigger: "messages.upsert",
    execute: async (sock, msg) => {
        if (!msg?.message || msg.key?.fromMe) return;
        const jid = msg.key?.remoteJid;
        if (!jid?.endsWith("@g.us") || !settings.get(jid).antispam) return;

        const sender = identity.getSender(msg);
        if (!sender) return;

        const text = msg.message.conversation ||
            msg.message.extendedTextMessage?.text ||
            msg.message.imageMessage?.caption ||
            msg.message.videoMessage?.caption ||
            "";
        if (!text.trim()) return;

        let metadata;
        try {
            metadata = await sock.groupMetadata(jid);
        } catch (error) {
            console.error("[ANTISPAM] Could not read group members:", error.message);
            return;
        }

        const member = (metadata.participants || []).find(participant =>
            identity.normalize(participant.id || participant.jid || "") === sender
        );
        if (member?.admin) return;

        const now = Date.now();
        const key = jid + ":" + sender;
        const tracker = global.spamTracker instanceof Map
            ? global.spamTracker
            : (global.spamTracker = new Map());
        const timestamps = (tracker.get(key) || []).filter(time => now - time < 5000);
        timestamps.push(now);
        tracker.set(key, timestamps);

        // Bound memory when groups and participants change over a long-running session.
        global.spamTrackerCleanupCounter = (global.spamTrackerCleanupCounter || 0) + 1;
        if (tracker.size > 1000 || global.spamTrackerCleanupCounter % 100 === 0) {
            for (const [entryKey, values] of tracker) {
                const fresh = values.filter(time => now - time < 5000);
                if (fresh.length) tracker.set(entryKey, fresh);
                else tracker.delete(entryKey);
            }
            if (tracker.size > 5000) {
                for (const entryKey of tracker.keys()) {
                    tracker.delete(entryKey);
                    if (tracker.size <= 4000) break;
                }
            }
        }

        if (timestamps.length < 5) return;

        const mentionId = msg.key.participant || msg.key.participantAlt || sender;
        await sock.sendMessage(jid, { delete: msg.key });
        try {
            audit.record(jid, {
                type: "antispam.delete",
                actor: sender,
                target: mentionId,
                reason: "Five text messages within five seconds"
            });
        } catch (error) {
            console.error("[ANTISPAM] Could not record moderation event:", error.message);
        }

        await sock.sendMessage(jid, {
            text: t(jid, "admin.spam_detected")
                .replaceAll("{user}", "@" + mentionId.split("@")[0]),
            mentions: [mentionId]
        });
        tracker.delete(key);
    }
};
