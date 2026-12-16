const { t } = require("../../lib/lang");
const session = require("../../lib/session");
const identity = require("../../lib/identity");

module.exports = {
    name: "kickall",
    description: "Remove all non-admin members",
    category: "admin",
    permission: "admin",
    usage: ".kickall",

    execute: async (sock, msg) => {
        const jid = msg.key.remoteJid;

        if (!jid.endsWith("@g.us")) {
            return sock.sendMessage(jid, {
                text: t(jid, "group_only")
            });
        }

        const metadata = await sock.groupMetadata(jid);
        const myNumber = sock.user.id
            .split("@")[0]
            .split(":")[0];

        const members = metadata.participants.filter(p => {
            const number = p.id
                .split("@")[0]
                .split(":")[0];

            return !p.admin && number !== myNumber;
        });

        if (!members.length) {
            return sock.sendMessage(jid, {
                text: t(jid, "admin.kickall_none")
            });
        }

        const pendingSession = {
            type: "kickall",
            initiator: identity.getSender(msg),
            members,
            expires: Date.now() + 30000
        };
        if (!session.start(jid, pendingSession)) {
            return sock.sendMessage(jid, {
                text: "Finish or cancel the current interactive session before starting another."
            });
        }

        setTimeout(async () => {
            // An older timeout must not clear a newer confirmation request.
            if (!session.deleteIfCurrent(jid, pendingSession)) {
                return;
            }

            try {
                await sock.sendMessage(jid, {
                    text: t(jid, "admin.kickall_expired")
                });
            } catch (error) {
                console.error("[KICKALL] Expiry notification failed:", error.message);
            }
        }, 30000);

        const warning = t(jid, "admin.kickall_confirm")
            .replace("{{count}}", members.length);

        await sock.sendMessage(jid, {
            text: warning
        });
    }
};
