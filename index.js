// Run the bot under a small supervisor so .restart can start it again.
if (require.main === module && !process.env.NEXORA_SUPERVISED) {
    require("./lib/supervisor").run(__filename);
    return;
}

const { t } = require("./lib/lang");
const { default: makeWASocket, useMultiFileAuthState, DisconnectReason, fetchLatestWaWebVersion, downloadMediaMessage, normalizeMessageContent, Browsers } = require("@whiskeysockets/baileys");
const pino = require("pino");
const fs = require("fs");
const { loadCommands, loadPluginCommands, handleMessage } = require("./handler");
const { loadEvents, runEvents } = require("./eventHandler");
const settings = require("./lib/settings");
const restart = require("./lib/restart");
const { RESTART_EXIT_CODE } = require("./lib/supervisor");


const setup = require("./lib/setup");
const { version: BOT_VERSION } = require("./package.json");

const botName =
    settings.get("global").bot_name ||
    "NEXORA";

const logStore = require("./lib/logger");
const originalLog = console.log;
const originalWarn = console.warn;
const originalError = console.error;

function sanitizeConsoleValue(value, depth = 0) {
    if (depth > 4) return "[Max depth]";
    if (value instanceof Error) return value.stack || value.message;
    if (typeof value === "string") {
        return value.replace(/(["']?(?:session|auth|secret|token|creds|cipher|mac|private.?key|keymaterial)["']?\s*[:=]\s*["']?)(?:Bearer\s+)?[^\s,"'&}]+/gi, "$1[REDACTED]");
    }
    if (Buffer.isBuffer(value)) return `[Buffer redacted: ${value.length} bytes]`;
    if (Array.isArray(value)) return value.slice(0, 30).map(item => sanitizeConsoleValue(item, depth + 1));
    if (value && typeof value === "object") {
        const keys = Object.keys(value);
        if (keys.some(key => /remoteJid|messageSecret|senderKeyDistributionMessage/i.test(key)) &&
            keys.some(key => /message|key/i.test(key))) return "[REDACTED: WhatsApp message/event data]";
        const safe = {};
        for (const key of keys.slice(0, 50)) {
            if (/auth|session|secret|token|creds|signal|cipher|mac|private.?key|keymaterial/i.test(key)) safe[key] = "[REDACTED]";
            else safe[key] = sanitizeConsoleValue(value[key], depth + 1);
        }
        if (keys.length > 50) safe.__truncated = true;
        return safe;
    }
    return value;
}

console.log = (...args) => {
    const safeArgs = args.map(arg => sanitizeConsoleValue(arg));
    const text = safeArgs.map(arg => {
        if (typeof arg === "string") return arg;
        if (arg instanceof Error) return arg.message;
        return "";
    }).join(" ");

    // Suppress only serialized WhatsApp message dumps.
    if (
        /"remoteJid"\s*:/.test(text) &&
        /"message"\s*:/.test(text) &&
        /"key"\s*:/.test(text)
    ) {
        return;
    }

    // Keep noisy debug output and pairing codes out of the log.
    if (
        text.startsWith("COMMAND:") ||
        text.startsWith("ARGS:") ||
        text.startsWith("GOODBYE EVENT:") ||
        text.startsWith("LEAVING USER:") ||
        text.startsWith("[STATUS]")
    ) {
        return;
    }

    if (!text.includes("PAIR CODE")) {
        logStore.log(...safeArgs);
    }

    originalLog(...safeArgs);
};

console.warn = (...args) => {
    const safeArgs = args.map(arg => sanitizeConsoleValue(arg));
    logStore.warn(...safeArgs);
    originalWarn(...safeArgs);
};

console.error = (...args) => {
    const safeArgs = args.map(arg => sanitizeConsoleValue(arg));
    logStore.error(...safeArgs);
    originalError(...safeArgs);
};

// Keep encryption keys printed by libsignal out of the console and .logs.
require("./lib/redact-session").install();

let reconnectTimer = null;
let shuttingDown = false;
let activeSock = null;
let startInProgress = false;
function clearReconnectTimer() {
    if (!reconnectTimer) return;
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
}
function scheduleReconnect(delay = 3000) {
    if (shuttingDown || reconnectTimer) return;
    reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        if (!shuttingDown && !activeSock) startBot();
    }, delay);
}
async function startBot() {
    if (shuttingDown || startInProgress || activeSock) return;
    startInProgress = true;
    let sock = null;
    try {
    
    const { state, saveCreds } = await useMultiFileAuthState("./session");
        if (shuttingDown) return;

        // Resolve the current WhatsApp Web client revision instead of relying
        // on Baileys' bundled default, which may be rejected with HTTP 405.
        const waVersionResult = await fetchLatestWaWebVersion();
        if (!waVersionResult.isLatest) {
            console.warn("[WHATSAPP VERSION] Failed to fetch current WhatsApp Web version; fallback may be rejected:", waVersionResult.error?.message || "unknown error");
        } else {
            console.log("[WHATSAPP VERSION] Using fetched version:", waVersionResult.version.join("."));
        }

        // WA_BROWSER=android pairs the bot as an Android companion device. WhatsApp
        // withholds view-once media from "web" companions, so .vv only works with
        // this identity. It is applied when the number is paired, so changing it
        // needs a fresh pairing (delete the session folder).
        require("dotenv").config({ override: true });
        const wantAndroid = String(process.env.WA_BROWSER || "").toLowerCase() === "android";
        if (wantAndroid && typeof Browsers?.android !== "function") {
            console.log("[BROWSER] WA_BROWSER=android needs a newer Baileys; using the default identity.");
        }
        const browser = wantAndroid && typeof Browsers?.android === "function" ? Browsers.android("13") : undefined;

        console.log("[BROWSER] Device identity:", browser ? "Android (WA_BROWSER=android)" : "default web");

        sock = makeWASocket({
            version: waVersionResult.version,
            auth: state,
            printQRInTerminal: false,
            ...(browser ? { browser } : {}),
            logger: pino({ level: process.env.BAILEYS_LOG_LEVEL || "warn" })
        });
        activeSock = sock;
        global.sock = sock;
        global.sockReady = false;

const outgoingMessageGuard = require("./lib/outgoing-message-guard");

const originalSendMessage = sock.sendMessage.bind(sock);

sock.sendMessage = async (jid, content, options) => {

    try {

        const config = settings.get("global");
        const isSticker = Boolean(content?.sticker);

        if (!isSticker && config.autotyping) {

            await sock.sendPresenceUpdate("composing", jid);
            await new Promise(resolve => setTimeout(resolve, 5000));
            await sock.sendPresenceUpdate("available", jid);

        } else if (!isSticker && config.autorecording) {

            await sock.sendPresenceUpdate("recording", jid);
            await new Promise(resolve => setTimeout(resolve, 5000));
            await sock.sendPresenceUpdate("available", jid);

        }

    } catch (err) {
        console.log("PRESENCE ERROR:", err);
    }

    const sentMessage = await originalSendMessage(jid, content, options);
    outgoingMessageGuard.remember(sentMessage?.key);
    return sentMessage;
}; // <- THIS } WAS MISSING

sock.ev.on("creds.update", saveCreds);

// ===== STATUS SAVER LISTENER START =====
const identity = require("./lib/identity"); // removed duplicate settings

// Statuses live 24h. After a disconnect WhatsApp redelivers the ones that were
// missed while offline, so the age limit must cover the whole lifetime.
const STATUS_MAX_AGE_SECONDS = 24 * 60 * 60;
const STATUS_SAVE_ATTEMPTS = 3;
const SEEN_STATUS_FILE = "./database/status-seen.json";
const seenStatusIds = new Set(
    (() => {
        try { return JSON.parse(require("fs").readFileSync(SEEN_STATUS_FILE, "utf8")); } catch { return []; }
    })()
);
let statusQueue = Promise.resolve();

function persistSeenStatuses() {
    try {
        require("fs").writeFileSync(SEEN_STATUS_FILE, JSON.stringify([...seenStatusIds]));
    } catch { /* best effort */ }
}

function markStatusSeen(id) {
    seenStatusIds.add(id);
    if (seenStatusIds.size > 1000) seenStatusIds.delete(seenStatusIds.values().next().value);
    persistSeenStatuses();
}

function statusLog(reason, msg) {
    console.log(`[STATUS-SAVER] Skipped ${msg.key.id} (${reason}) from ${msg.key.participantAlt || msg.key.participant || "unknown"}`);
}

function isOwnStatus(msg) {
    if (msg.key.fromMe) return true;
    const mine = [sock.user?.id, sock.user?.lid].filter(Boolean).map(identity.normalize);
    const poster = [msg.key.participant, msg.key.participantAlt].filter(Boolean).map(identity.normalize);
    return poster.some(id => mine.includes(id));
}

async function saveStatus(msg, ownerJid) {
    const content = normalizeMessageContent(msg.message);
    if (!content) return;

    const poster = identity.normalize(msg.key.participantAlt || msg.key.participant || "") || "unknown";
    const header = `📌 Status from +${poster}${msg.pushName ? ` (${msg.pushName})` : ""}`;

    // Use the un-patched send so the typing/recording delay never applies here.
    const send = (payload) => originalSendMessage(ownerJid, payload);

    if (content.imageMessage || content.videoMessage || content.audioMessage) {
        const buffer = await downloadMediaMessage(msg, "buffer", {}, { logger: sock.logger, reuploadRequest: sock.updateMediaMessage });
        if (content.imageMessage) {
            const caption = content.imageMessage.caption;
            return send({ image: buffer, caption: caption ? `${header}\n\n${caption}` : header });
        }
        if (content.videoMessage) {
            const caption = content.videoMessage.caption;
            return send({ video: buffer, caption: caption ? `${header}\n\n${caption}` : header });
        }
        await send({ text: header });
        return send({ audio: buffer, mimetype: content.audioMessage.mimetype || "audio/ogg; codecs=opus", ptt: Boolean(content.audioMessage.ptt) });
    }

    const text = content.conversation || content.extendedTextMessage?.text;
    if (text) return send({ text: `${header}\n\n${text}` });
    // Anything else (reactions, protocol/deletion messages, key distribution) is not a status.
}

sock.ev.on("messages.upsert", ({ messages }) => {
    for (const msg of messages || []) {
        if (!msg?.key?.id || msg.key.remoteJid !== "status@broadcast") continue;
        if (!settings.get("global").status_saver) return;
        if (!msg.message) { statusLog("empty - WhatsApp sent no content", msg); continue; }
        if (isOwnStatus(msg)) continue;
        if (seenStatusIds.has(msg.key.id)) continue;

        const ts = Number(msg.messageTimestamp);
        if (ts && Date.now() / 1000 - ts > STATUS_MAX_AGE_SECONDS) { statusLog("older than 24h", msg); continue; }

        const ownerNumber = identity.getBotOwner();
        if (!ownerNumber) continue;

        // Claim the id now so a duplicate delivery cannot queue it twice; it is
        // released again if every attempt fails so a redelivery can retry.
        seenStatusIds.add(msg.key.id);
        statusQueue = statusQueue.then(async () => {
            let lastError;
            for (let attempt = 1; attempt <= STATUS_SAVE_ATTEMPTS; attempt++) {
                try {
                    await saveStatus(msg, ownerNumber + "@s.whatsapp.net");
                    markStatusSeen(msg.key.id);
                    console.log(`[STATUS-SAVER] Saved status ${msg.key.id} from ${msg.key.participantAlt || msg.key.participant || "unknown"}`);
                    return;
                } catch (error) {
                    lastError = error;
                    if (attempt < STATUS_SAVE_ATTEMPTS) await new Promise(r => setTimeout(r, 2000 * attempt));
                }
            }
            seenStatusIds.delete(msg.key.id);
            console.error(`[STATUS-SAVER] Save failed for ${msg.key.id} after ${STATUS_SAVE_ATTEMPTS} attempts:`, lastError?.message || lastError);
        });
    }
});
// ===== STATUS SAVER LISTENER END =====

        // load commands ONCE
        loadCommands();
        loadPluginCommands();
        loadEvents();


        sock.ev.on("connection.update", async (update) => {
            const { connection, lastDisconnect } = update;

            if (connection === "open") {
                clearReconnectTimer();
                if (activeSock === sock && global.sock === sock) global.sockReady = true;

                require("./lib/scheduler").start(sock);
                await restart.announce(sock);
                
                const owner =
    sock.user.id.split(":")[0];

const ownerDB =
    require("./lib/owner");

const data = ownerDB.get();

if (!data || data.botOwner !== owner) {

    ownerDB.set(owner);
    setup.clearPhone();

}
                const info = ownerDB.get();

if (!info.welcomed) {

    try {

        await sock.sendMessage(
            owner + "@s.whatsapp.net",
            {
                image: fs.readFileSync("./assets/menu.png"),

                caption:
`━━━━━━━━━━━━━━━
🤖 *NEXORA*

Welcome *${sock.user.name || "Owner"}*! 🎉

Your WhatsApp has been linked successfully.

👑 You are now the owner of this NEXORA instance.

🚀 Start by typing:

*.menu*

Useful commands:

• .menu
• .setsudo
• .ping

🔑 *API Configuration*

Want to use API-powered commands?

Type *.env* and follow the instructions
to configure your API keys.

Use *.env status* to check your API setup.

Enjoy your new assistant!

━━━━━━━━━━━━━━━

Made with ❤️ by
*𝚃𝚑𝚎 𝚠𝚑𝚒𝚜*`
            }
        );

        ownerDB.welcomed();

        

    } catch (err) {
        console.error("[OWNER WELCOME] Welcome message failed:", err.stack || err.message);
    }

}


    const number =
        sock.user.id.split(":")[0];


    const uptime = () => {

        const seconds =
            Math.floor((Date.now() - START_TIME) / 1000);

        const hours =
            Math.floor(seconds / 3600);

        const minutes =
            Math.floor((seconds % 3600) / 60);

        const secs =
            seconds % 60;

        return `${hours}h ${minutes}m ${secs}s`;

    };


    console.log(`
╔════════════════════════════════╗
║        🤖 BOT ONLINE           ║
╠════════════════════════════════╣
║ BOT NAME:
║ ${botName}
║
║ 📱NUMBER:
║ +${number}
║
║ 📦 VERSION:
║ ${BOT_VERSION}
║
║ ⚡ STATUS:
║ Connected ✅
║
║ ⏱️ UPTIME:
║ ${uptime()}
╚════════════════════════════════╝
    `);

            }

            if (connection === "close") {
                if (activeSock === sock) activeSock = null;
                if (global.sock === sock) global.sockReady = false;
                clearReconnectTimer();

                const statusCode = lastDisconnect?.error?.output?.statusCode;

                console.log("❌ Connection closed. Code:", statusCode);

                if (statusCode !== DisconnectReason.loggedOut) {
                    scheduleReconnect(3000);
                }
            }
        });
        sock.ev.on("messages.upsert", async ({ messages }) => {

    // Cache every message in the upsert batch before command handling.
    // Baileys may deliver multiple messages in one messages.upsert event.
    const messageCache = require("./lib/messageCache");
    for (const incoming of messages || []) {
        if (incoming?.message && !incoming.key?.fromMe) {
            messageCache.save(incoming);
        }
        // Diagnostic for .vv: WhatsApp may deliver view-once messages to this
        // linked device without any content. Log that (never the content).
        if (!incoming?.message && incoming?.key && !incoming.key.fromMe &&
            !incoming.key.remoteJid?.endsWith("@g.us") && settings.get("global").viewonce_save) {
            console.log("[VV] Empty message received:", incoming.key.id,
                "stubType:", incoming.messageStubType ?? "none",
                "- probably a view-once: WhatsApp does not send its content to web-type linked devices (see WA_BROWSER).");
        }
    }

    for (const msg of messages || []) {
        if (!msg?.message || !msg.key) continue;
        // Ignore echoes of messages sent by this socket. They must never be
        // reprocessed as interactive-session answers (for example World Chain).
        if (outgoingMessageGuard.isBotSent(msg.key)) continue;
        try {
    // Allow bot-owner commands to reach handler.js.
        // handler.js ignores outgoing messages that are not commands.
        const commandText =
        msg.message?.conversation ||
        msg.message?.extendedTextMessage?.text ||
        msg.message?.imageMessage?.caption ||
        msg.message?.videoMessage?.caption ||
        "";

    // Let handler.js decide whether outgoing/self messages
    // should be accepted. This is required for interactive
    // sessions such as Facebook/TikTok quality selection.
    // Do NOT discard "2", "yes", etc. here.


    // ===== GLOBAL AUTO READ START =====
    try {
        const fs = require("fs");
        const readPath = "./database/read.json";

        if (fs.existsSync(readPath)) {
            const readDB = JSON.parse(fs.readFileSync(readPath));
            if (readDB.global && msg.key.remoteJid !== "status@broadcast") {
                await sock.readMessages([msg.key]); // marks blue ticks (never for statuses)
            }
        }
    } catch (err) {
        console.log("AUTO READ ERROR:", err);
    }
    // ===== GLOBAL AUTO READ END =====

    // The full upsert batch was cached above for commands such as .vv.
        //sock.ev.on("messages.upsert", async ({ messages }) => {

    //const msg = messages[0];
           // const messageCache = require("./lib/messageCache");

// Save every incoming message
//if (msg.message && !msg.key.fromMe) {
    //messageCache.save(msg);
            // AUTO RECORDING ON RECEIVE
try {
    const config = settings.get("global");
    if (config.autorecording &&!msg.key.fromMe) {
        await sock.sendPresenceUpdate("recording", msg.key.remoteJid);
    }
} catch (err) {
    console.log("AUTO RECORD ERROR:", err);
}
//}
            const identity = require("./lib/identity");
            const afk = require("./lib/afk");
            const botId = sock.user.id.split(":")[0];

const senderId = identity.getSender(msg);

if (senderId === botId && !msg.key?.fromMe) {
    continue;
}
  

            


const sender = identity.getSender(msg);

const activity = require("./lib/activity");

// Only record activity from real users in groups
if (
    !msg.key.fromMe &&
    msg.key.remoteJid.endsWith("@g.us")
) {
    activity.update(
        msg.key.remoteJid,
        sender
    );
}


    const read = require("./lib/read");

    const user =
        msg.key.participant ||
        msg.key.remoteJid;


    if (read.get(user) && msg.key.remoteJid !== "status@broadcast") {

        await sock.readMessages([
            msg.key
        ]);

    }
            const context =
    msg.message?.extendedTextMessage?.contextInfo;

const mentions =
    context?.mentionedJid || [];

if (mentions.length) {

    for (const user of mentions) {

    if (!afk.has(user)) continue;

    const data = afk.get(user);

    const duration = afk.format(
        Date.now() - data.time
    );
    

    await sock.sendMessage(
        msg.key.remoteJid,
        {
            text:
`${t(msg.key.remoteJid, "owner.afk_user")}
${t(msg.key.remoteJid, "owner.afk_return_reason")}
${data.reason}

${t(msg.key.remoteJid, "owner.afk_user_away")}
${duration}

${t(msg.key.remoteJid, "owner.afk_user_footer")}`
            
        }
    );
    break;
    }
}      
try { await runEvents("messages.upsert", sock, msg); } catch (error) { console.error("[MESSAGE EVENTS] Dispatch error:", error.stack || error.message); }
try { await handleMessage(sock, msg); } catch (error) { console.error("[MESSAGE HANDLER] Dispatch error:", error.stack || error.message); }
        } catch (error) {
            console.error("[MESSAGE PROCESSING] Failed for one message:", error.stack || error.message);
        }
    }

}); 
    
     sock.ev.on("group-participants.update", async (update) => {

    try { await runEvents("group-participants.update", sock, update); } catch (error) { console.error("[GROUP EVENTS] Dispatch error:", error.stack || error.message); }

});
sock.ev.on("messages.update", async (updates) => {
    try { await runEvents("messages.update", sock, updates); } catch (error) { console.error("[MESSAGE UPDATE EVENTS] Dispatch error:", error.stack || error.message); }
});
        sock.ev.on("presence.update", ({ id, presences }) => {

    const presence = require("./lib/presence");

    for (const user in presences) {

        const state = presences[user]?.lastKnownPresence;

        if (
            state === "available" ||
            state === "composing" ||
            state === "recording" ||
            state === "paused"
        ) {
            presence.set(user);
        }

    }

});

      sock.ev.on("call", async calls => {

    const config = settings.get("global");

    if (!config.anticall) return;

    for (const call of calls) {

        try {

            await sock.rejectCall(call.id, call.from);

        

        } catch (err) {
            console.log("ANTICALL ERROR:", err);
        }

    }

});
        // Request pairing code only after Baileys emits its QR-ready event.
        // QR events also occur in phone-number pairing mode.
        let pairingCodeRequested = false;
        sock.ev.on("connection.update", async ({ qr }) => {
            if (!qr || sock.authState.creds.registered || pairingCodeRequested) return;
            pairingCodeRequested = true;

            try {
                const phone = setup.getPhone()?.trim();
                if (!phone) {
                    console.log("[PAIRING] Missing phone in database/setup.json. Add the number and restart.");
                    return;
                }
                if (phone === "237612345678" || !/^\d{7,15}$/.test(phone)) {
                    console.log("[PAIRING] Invalid phone in database/setup.json. Use digits only, country code included (7–15 digits).");
                    return;
                }

                console.log(`📱 Phone number found: +${phone}`);
                console.log("⏳ Requesting pairing code after WhatsApp QR readiness...");

                const code = await sock.requestPairingCode(phone);
                if (activeSock !== sock || sock.authState.creds.registered) return;

                console.log("\n======================");
                console.log("PAIR CODE 👉", code);
                console.log("======================\\n");
            } catch (err) {
                console.error("[PAIRING] Code request failed:", err.message || err);
            }
        });

    } catch (err) {
        console.error("[BOT STARTUP] Fatal error:", err.stack || err.message);
        if (sock && activeSock === sock) activeSock = null;
        if (sock && sock.ws && typeof sock.ws.close === "function") {
            try { sock.ws.close(); } catch (_) {}
        }
        scheduleReconnect(5000);
    } finally {
        startInProgress = false;
    }
}
const START_TIME = Date.now();

global.START_TIME = START_TIME;


function shutdown(signal, exitCode = 0) {
    if (shuttingDown) return;
    shuttingDown = true;
    clearReconnectTimer();

    console.log(`[SHUTDOWN] ${signal} received. Stopping scheduler and closing WhatsApp connection.`);

    try {
        require("./lib/scheduler").stop();
    } catch (error) {
        console.error("[SHUTDOWN] Scheduler stop failed:", error.message);
    }

    const sock = activeSock;
    activeSock = null;
    if (global.sock === sock) {
        global.sock = null;
        global.sockReady = false;
    }

    if (!sock?.ws || typeof sock.ws.close !== "function") {
        process.exit(exitCode);
        return;
    }

    let finished = false;
    const forceExit = setTimeout(() => finish(exitCode), 5000);
    const finish = (code = exitCode) => {
        if (finished) return;
        finished = true;
        clearTimeout(forceExit);
        process.exit(code);
    };

    try {
        if (typeof sock.ws.once === "function") {
            sock.ws.once("close", () => finish(exitCode));
        }
        sock.ws.close();
    } catch (error) {
        console.error("[SHUTDOWN] Socket close failed:", error.message);
        finish(1);
    }
}
// "on", not "once": a terminal Ctrl+C can arrive twice (direct and forwarded).
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
// The delay lets the "restarting" reply leave before the socket closes.
restart.onRestart(() => setTimeout(() => shutdown("RESTART", RESTART_EXIT_CODE), 1500));

async function boot() {
    try {
        // Python dependencies work on Android/Termux too.
        await require("./scripts/install-python-deps")();

        const isAndroid =
            require("node:os").platform() === "android" ||
            Boolean(process.env.TERMUX_VERSION) ||
            Boolean(process.env.ANDROID_ROOT) ||
            (process.env.PREFIX || "").includes("com.termux");

        if (isAndroid) {
            console.log("📱 Android/Termux detected: skipping Linux-only Lottie converter setup.");
        } else {
            await require("./scripts/install-lottie-converter")();
        }

        startBot();
    } catch (error) {
        console.error("❌ Startup dependency setup failed:", error.message);
        process.exit(1);
    }
}

boot();
