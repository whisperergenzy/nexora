const settings = require("../lib/settings");
const identity = require("../lib/identity");
const unreplied = require("../lib/unreplied");
const { describe, timestampMs, isPrivateChat } = require("../lib/chatText");

module.exports = {
    name: "unreplied",
    trigger: "messages.upsert",

    execute: async (sock, msg) => {
        if (!msg?.key || !msg.message) return;

        const remoteJid = msg.key.remoteJid;
        if (!isPrivateChat(remoteJid)) return;

        const text = describe(msg.message);
        if (text === null) return;

        // The same person can appear as a phone JID or a LID: track both.
        const ids = [remoteJid, msg.key.remoteJidAlt]
            .filter(Boolean)
            .map(identity.normalize)
            .filter(Boolean);
        if (!ids.length) return;

        // Never track the owner's own "message yourself" chat.
        const owner = identity.getBotOwner();
        const self = [sock.user?.id, sock.user?.lid].filter(Boolean).map(identity.normalize);
        if (ids.some(id => id === owner || self.includes(id))) return;

        const at = timestampMs(msg);

        if (msg.key.fromMe) {
            // Commands typed by the owner (such as .unreplied itself) are not replies.
            const prefix = settings.get("global").prefix || ".";
            if (text.trim().startsWith(prefix)) return;
            unreplied.recordReply(ids, { at, jid: remoteJid });
            return;
        }

        const phoneJid = [remoteJid, msg.key.remoteJidAlt].find(jid => jid?.endsWith("@s.whatsapp.net"));
        unreplied.recordIncoming(ids, {
            at,
            text,
            name: msg.pushName || "",
            jid: remoteJid,
            number: phoneJid ? identity.normalize(phoneJid) : ""
        });
    }
};
