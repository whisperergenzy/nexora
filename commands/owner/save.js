const { t } = require("../../lib/lang");
const identity = require("../../lib/identity");
const messageCache = require("../../lib/messageCache");
const { saveStatus } = require("../../lib/status-save");

module.exports = {
    name: "save",
    description: "Reply to a status to save it",
    category: "owner",
    permission: "owner",
    usage: ".save (reply to a status)",

    execute: async (sock, msg) => {
        const here = msg.key.remoteJid;
        const context = msg.message?.extendedTextMessage?.contextInfo;

        // A status reply lives in the poster's chat, so everything this command
        // says goes to the owner's own chat instead.
        const owner = identity.getBotOwner();
        const ownerJid = owner ? owner + "@s.whatsapp.net" : null;
        if (!ownerJid) return;
        const send = payload => sock.sendMessage(ownerJid, payload);

        if (context?.remoteJid !== "status@broadcast" || !context.quotedMessage) {
            return send({ text: t("owner.save_usage") });
        }

        const key = { remoteJid: "status@broadcast", id: context.stanzaId, participant: context.participant };
        const cached = messageCache.get(context.stanzaId);
        const status = cached?.key?.remoteJid === "status@broadcast"
            ? cached
            : { key, message: context.quotedMessage };

        try {
            if (!await saveStatus(sock, status, send)) {
                return send({ text: t("owner.save_failed") });
            }
        } catch (error) {
            console.error("[SAVE] Status save failed:", error.message);
            return send({ text: t("owner.save_failed") });
        }

        // Remove the ".save" reply from the poster's chat.
        if (here !== ownerJid) {
            try {
                await sock.sendMessage(here, { delete: msg.key });
            } catch (error) {
                console.error("[SAVE] Could not delete the reply:", error.message);
            }
        }
    }
};
