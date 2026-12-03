const settings = require("../../lib/settings");

module.exports = {
    name: "antiviewonce",
    description: "Monitor unavailable view-once messages",
    category: "owner",
    permission: "owner",
    usage: ".antiviewonce on/off",
    execute: async (sock, msg, args = []) => {
        const jid = msg.key.remoteJid;
        const option = (args[0] || "").toLowerCase();
        if (!["on", "off", "status"].includes(option)) {
            return sock.sendMessage(jid, {
                text: "Usage: .antiviewonce on | off | status\n\nWhen enabled, NEXORA notifies the owner if WhatsApp sends a view-once placeholder without the original media."
            });
        }
        if (option === "status") {
            const enabled = Boolean(settings.get("global").antiviewonce);
            return sock.sendMessage(jid, { text: "Anti-View-Once monitor: " + (enabled ? "ON" : "OFF") });
        }
        const enabled = option === "on";
        settings.set("global", "antiviewonce", enabled);
        return sock.sendMessage(jid, {
            text: enabled
                ? "Anti-View-Once monitor enabled. NEXORA will notify the owner when WhatsApp withholds view-once media from this linked device. It cannot recover media that WhatsApp does not deliver."
                : "Anti-View-Once monitor disabled."
        });
    }
};
