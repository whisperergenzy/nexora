const settings = require("../lib/settings");
const identity = require("../lib/identity");
const catchup = require("../lib/catchup");
const { describe, timestampMs, getContextInfo } = require("../lib/chatText");

// Records messages of the groups where the owner turned .catchup on.
module.exports = {
    name: "catchup",
    trigger: "messages.upsert",

    execute: async (sock, msg) => {
        if (!msg?.key || !msg.message) return;

        const jid = msg.key.remoteJid;
        if (!jid?.endsWith("@g.us")) return;
        if (!settings.get(jid).catchup) return;

        const text = describe(msg.message);
        if (text === null) return;

        const fromMe = msg.key.fromMe === true;

        // Commands typed by the owner are not part of the conversation.
        const prefix = settings.get("global").prefix || ".";
        if (fromMe && text.trim().startsWith(prefix)) return;

        const ownerIds = [identity.getBotOwner(), sock.user?.id, sock.user?.lid]
            .filter(Boolean)
            .map(identity.normalize)
            .filter(Boolean);

        const senderIds = [msg.key.participant, msg.key.participantAlt]
            .filter(Boolean)
            .map(identity.normalize)
            .filter(Boolean);

        const context = getContextInfo(msg.message);
        const mentioned = (context?.mentionedJid || []).map(identity.normalize).filter(Boolean);
        const repliedTo = context?.participant ? identity.normalize(context.participant) : "";

        const forMe = !fromMe && (
            mentioned.some(id => ownerIds.includes(id)) ||
            (repliedTo && ownerIds.includes(repliedTo))
        );

        const phoneId = [msg.key.participant, msg.key.participantAlt]
            .find(id => id?.endsWith("@s.whatsapp.net"));
        const number = phoneId ? identity.normalize(phoneId) : (senderIds[0] || "");

        catchup.add(jid, {
            id: msg.key.id || "",
            at: timestampMs(msg),
            from: fromMe ? "" : number,
            name: fromMe ? "" : (msg.pushName || ""),
            text,
            me: fromMe || senderIds.some(id => ownerIds.includes(id)),
            forMe
        });
    }
};
