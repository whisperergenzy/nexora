const { t } = require("../../lib/lang");
const settings = require("../../lib/settings");
const identity = require("../../lib/identity");

function resolveParticipantIds(sock, participant) {
    const ids = [
        participant.id,
        participant.jid,
        participant.phoneNumber,
        participant.lid
    ].filter(Boolean);

    const resolved = [];

    for (const value of ids) {
        resolved.push(identity.normalize(value));

        // WhatsApp may expose the sender as a LID while group metadata
        // exposes the same participant through a phone-number JID (or vice versa).
        const mapping = sock.signalRepository?.lidMapping;
        if (typeof mapping?.getPhoneNumber === "function") {
            try {
                const phone = mapping.getPhoneNumber(value);
                if (phone) resolved.push(identity.normalize(phone));
            } catch {}
        }
    }

    return [...new Set(resolved.filter(Boolean))];
}

module.exports = {
    name: "autoreact",
    aliases: ["ar"],
    description: "Automatically react to messages",
    category: "tools",
    permission: "sudo",
    usage: ".autoreact on\\n.autoreact off\\n.autoreact status",

    execute: async (sock, msg, args) => {
        const jid = msg.key.remoteJid;
        const option = (args[0] || "").toLowerCase();

        if (!jid) return;

        // Groups: only admins can change autoreact.
        if (jid.endsWith("@g.us")) {
            const metadata = await sock.groupMetadata(jid);
            const senderIds = [
                identity.getSender(msg),
                msg.key?.participant,
                msg.key?.participantAlt,
                msg.key?.remoteJidAlt
            ]
                .filter(Boolean)
                .map(identity.normalize)
                .filter(Boolean);

            // Resolve sender LIDs to phone numbers as well, so they can be
            // matched against whichever identifier groupMetadata returns.
            const mapping = sock.signalRepository?.lidMapping;
            if (typeof mapping?.getPhoneNumber === "function") {
                for (const value of [
                    msg.key?.participant,
                    msg.key?.participantAlt,
                    msg.key?.remoteJidAlt
                ].filter(Boolean)) {
                    try {
                        const phone = mapping.getPhoneNumber(value);
                        if (phone) senderIds.push(identity.normalize(phone));
                    } catch {}
                }
            }

            const senderSet = new Set(senderIds);
            const member = metadata.participants.find(participant =>
                resolveParticipantIds(sock, participant).some(id => senderSet.has(id))
            );

            if (!member || !["admin", "superadmin"].includes(member.admin)) {
                return sock.sendMessage(jid, {
                    text: t(jid, "admin_only")
                });
            }
        }

        if (!["on", "off", "status"].includes(option)) {
            return sock.sendMessage(jid, {
                text: t(jid, "tools.autoreact_usage")
            });
        }

        const enabled = !!settings.get(jid).autoreact;

        if (option === "status") {
            return sock.sendMessage(jid, {
                text: t(
                    jid,
                    enabled
                        ? "tools.autoreact_status_on"
                        : "tools.autoreact_status_off"
                )
            });
        }

        const value = option === "on";

        settings.set(jid, "autoreact", value);

        return sock.sendMessage(jid, {
            text: t(
                jid,
                value
                    ? "tools.autoreact_enabled"
                    : "tools.autoreact_disabled"
            )
        });
    }
};
