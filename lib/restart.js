const settings = require("./settings");
const { t } = require("./lang");

const NOTICE_MAX_AGE_MS = 5 * 60 * 1000;
let handler = null;

// index.js registers how to shut the bot down for a restart.
function onRestart(callback) {
    handler = callback;
}

// Exiting only restarts the bot when something will start it again.
function isAvailable() {
    return Boolean(handler && (process.env.NEXORA_SUPERVISED || process.env.pm_id !== undefined));
}

// WhatsApp can deliver a message again after reconnecting.
// This stops the same .restart from restarting the bot in a loop.
function alreadyHandled(messageId) {
    return Boolean(messageId) && settings.get("global").lastRestartId === messageId;
}

function request(jid, messageId) {
    settings.set("global", "lastRestartId", messageId || "");
    settings.set("global", "restartNotice", { jid, time: Date.now() });
    handler();
}

async function announce(sock) {
    const notice = settings.get("global").restartNotice;
    if (!notice?.jid) return;

    settings.set("global", "restartNotice", null);
    if (Date.now() - notice.time > NOTICE_MAX_AGE_MS) return;

    try {
        await sock.sendMessage(notice.jid, { text: t(notice.jid, "owner.restart_done") });
    } catch (error) {
        console.error("[RESTART] Confirmation failed:", error.message);
    }
}

module.exports = { onRestart, isAvailable, alreadyHandled, request, announce };
