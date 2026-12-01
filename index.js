const { t } = require("./lib/lang");
const { default: makeWASocket, useMultiFileAuthState, DisconnectReason } = require("@whiskeysockets/baileys");
const pino = require("pino");
const fs = require("fs");
const { loadCommands, loadPluginCommands, handleMessage } = require("./handler");
const { loadEvents, runEvents } = require("./eventHandler");
const settings = require("./lib/settings");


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

        sock = makeWASocket({
            auth: state,
            printQRInTerminal: false,
            logger: pino({ level: process.env.BAILEYS_LOG_LEVEL || "warn" })
        });
        activeSock = sock;
        global.sock = sock;
        global.sockReady = false;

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

    return originalSendMessage(jid, content, options);
}; // <- THIS } WAS MISSING

sock.ev.on("creds.update", saveCreds);

// ===== STATUS SAVER LISTENER START =====
const identity = require("./lib/identity"); // removed duplicate settings

sock.ev.on("messages.upsert", async ({ messages, type }) => {
    if (type!== "notify") return;
    const msg = messages[0];
    if (!msg ||!msg.key) return;

    // WhatsApp statuses come from status@broadcast
    if (msg.key.remoteJid === "status@broadcast") {
        const isOn = settings.get("global").status_saver;
        if (!isOn) return;

        const owner = identity.getBotOwner() + "@s.whatsapp.net"; // add @s.whatsapp.net
        const who = msg.key.participant; // who posted the status

        try {
            // Forward the status to you
            await sock.sendMessage(owner, { forward: msg });
            console.log(`[STATUS] Forwarded status from ${who}`);
        } catch (e) {
            console.log("Status forward error:", e);
        }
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

    const msg = messages[0];
    if (!msg.message) return; // add this first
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
            if (readDB.global) {
                await sock.readMessages([msg.key]); // marks blue ticks
            }
        }
    } catch (err) {
        console.log("AUTO READ ERROR:", err);
    }
    // ===== GLOBAL AUTO READ END =====

    const messageCache = require("./lib/messageCache");
    // Save every incoming message
    if (msg.message &&!msg.key.fromMe) {
        messageCache.save(msg);
    }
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
    return;
}
  
    if (!msg.message) return;
            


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


    if (read.get(user)) {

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
        setTimeout(async () => {
            try {

                if (!sock.authState.creds.registered) {                    
const phone = setup.getPhone()?.trim();

if (!phone) {
    console.log(`
╔══════════════════════════════════════╗
║ 🤖 NEXORA SETUP                 ║
╚══════════════════════════════════════╝

❌ NO PHONE NUMBER FOUND

Please add your WhatsApp number to:

database/setup.json

Example:
{
  "phone": "447XXXXXXXXX or 2376XXXXXXXX"
}

Then save the file and restart the bot.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
`);
    return;
}

// Reject placeholder number
if (phone === "237612345678") {
    console.log(`
❌ INVALID PHONE NUMBER

The default/example number is still being used.

Please replace it in:
database/setup.json

Use your real WhatsApp number in international format.

Example:
{
  "phone": "447XXXXXXXXX or 2376XXXXXXXX"
}

Then restart the bot.
`);
    return;
}

// Validate Cameroon WhatsApp number
// Validate international WhatsApp number (allow any country)
if (!/^\d{7,15}$/.test(phone)) {
    console.log(`
❌ INVALID PHONE NUMBER

The number found in database/setup.json is not valid.

Current format:
${phone}

Required format:
447XXXXXXXXX or 2376XXXXXXXX

Example:
447XXXXXXXXX or 2376XXXXXXXX

Do not use:
+237 or +447 
spaces
dashes
or parentheses.

Please correct the number and restart the bot.
`);
    return;
}

console.log(`📱 Phone number found: +${phone}`);
console.log("⏳ Requesting WhatsApp pairing code...");

const code = await sock.requestPairingCode(phone);

console.log("\n======================");
console.log("PAIR CODE 👉", code);
console.log("======================\n");

  
                }

            } catch (err) {
                console.log("Pairing error:", err);
            }
        }, 4000);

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


function shutdown(signal) {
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
        process.exit(0);
        return;
    }

    let finished = false;
    const forceExit = setTimeout(() => finish(0), 5000);
    const finish = (code = 0) => {
        if (finished) return;
        finished = true;
        clearTimeout(forceExit);
        process.exit(code);
    };

    try {
        if (typeof sock.ws.once === "function") {
            sock.ws.once("close", () => finish(0));
        }
        sock.ws.close();
    } catch (error) {
        console.error("[SHUTDOWN] Socket close failed:", error.message);
        finish(1);
    }
}
process.once("SIGINT", () => shutdown("SIGINT"));
process.once("SIGTERM", () => shutdown("SIGTERM"));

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
        activeSock = sock;
        global.sock = sock;
        global.sockReady = false;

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

    return originalSendMessage(jid, content, options);
}; // <- THIS } WAS MISSING

sock.ev.on("creds.update", saveCreds);

// ===== STATUS SAVER LISTENER START =====
const identity = require("./lib/identity"); // removed duplicate settings

sock.ev.on("messages.upsert", async ({ messages, type }) => {
    if (type!== "notify") return;
    const msg = messages[0];
    if (!msg ||!msg.key) return;

    // WhatsApp statuses come from status@broadcast
    if (msg.key.remoteJid === "status@broadcast") {
        const isOn = settings.get("global").status_saver;
        if (!isOn) return;

        const owner = identity.getBotOwner() + "@s.whatsapp.net"; // add @s.whatsapp.net
        const who = msg.key.participant; // who posted the status

        try {
            // Forward the status to you
            await sock.sendMessage(owner, { forward: msg });
            console.log(`[STATUS] Forwarded status from ${who}`);
        } catch (e) {
            console.log("Status forward error:", e);
        }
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

    const msg = messages[0];
    if (!msg.message) return; // add this first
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
            if (readDB.global) {
                await sock.readMessages([msg.key]); // marks blue ticks
            }
        }
    } catch (err) {
        console.log("AUTO READ ERROR:", err);
    }
    // ===== GLOBAL AUTO READ END =====

    const messageCache = require("./lib/messageCache");
    // Save every incoming message
    if (msg.message &&!msg.key.fromMe) {
        messageCache.save(msg);
    }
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
    return;
}
  
    if (!msg.message) return;
            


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


    if (read.get(user)) {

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
        setTimeout(async () => {
            try {

                if (!sock.authState.creds.registered) {                    
const phone = setup.getPhone()?.trim();

if (!phone) {
    console.log(`
╔══════════════════════════════════════╗
║ 🤖 NEXORA SETUP                 ║
╚══════════════════════════════════════╝

❌ NO PHONE NUMBER FOUND

Please add your WhatsApp number to:

database/setup.json

Example:
{
  "phone": "447XXXXXXXXX or 2376XXXXXXXX"
}

Then save the file and restart the bot.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
`);
    return;
}

// Reject placeholder number
if (phone === "237612345678") {
    console.log(`
❌ INVALID PHONE NUMBER

The default/example number is still being used.

Please replace it in:
database/setup.json

Use your real WhatsApp number in international format.

Example:
{
  "phone": "447XXXXXXXXX or 2376XXXXXXXX"
}

Then restart the bot.
`);
    return;
}

// Validate Cameroon WhatsApp number
// Validate international WhatsApp number (allow any country)
if (!/^\d{7,15}$/.test(phone)) {
    console.log(`
❌ INVALID PHONE NUMBER

The number found in database/setup.json is not valid.

Current format:
${phone}

Required format:
447XXXXXXXXX or 2376XXXXXXXX

Example:
447XXXXXXXXX or 2376XXXXXXXX

Do not use:
+237 or +447 
spaces
dashes
or parentheses.

Please correct the number and restart the bot.
`);
    return;
}

console.log(`📱 Phone number found: +${phone}`);
console.log("⏳ Requesting WhatsApp pairing code...");

const code = await sock.requestPairingCode(phone);

console.log("\n======================");
console.log("PAIR CODE 👉", code);
console.log("======================\n");

  
                }

            } catch (err) {
                console.log("Pairing error:", err);
            }
        }, 4000);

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


function shutdown(signal) {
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
        process.exit(0);
        return;
    }

    let finished = false;
    const forceExit = setTimeout(() => finish(0), 5000);
    const finish = (code = 0) => {
        if (finished) return;
        finished = true;
        clearTimeout(forceExit);
        process.exit(code);
    };

    try {
        if (typeof sock.ws.once === "function") {
            sock.ws.once("close", () => finish(0));
        }
        sock.ws.close();
    } catch (error) {
        console.error("[SHUTDOWN] Socket close failed:", error.message);
        finish(1);
    }
}
process.once("SIGINT", () => shutdown("SIGINT"));
process.once("SIGTERM", () => shutdown("SIGTERM"));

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
