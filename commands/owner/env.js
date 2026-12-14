require("dotenv").config({ override: true });

const fs = require("fs");
const path = require("path");
const { t } = require("../../lib/lang");

const ENV_FILE = path.join(process.cwd(), ".env");

const KEYS = {
    NEWS_API_KEY: { label: "NewsAPI" },
    TMDB_API_KEY: { label: "TMDB" },
    GROQ_API_KEY: { label: "Groq" },
    JAMENDO_CLIENT_ID: { label: "Jamendo" }
};

function readEnv() {
    if (!fs.existsSync(ENV_FILE)) return {};
    const result = {};
    for (const line of fs.readFileSync(ENV_FILE, "utf8").split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith("#")) continue;
        const index = trimmed.indexOf("=");
        if (index === -1) continue;
        result[trimmed.slice(0, index).trim()] = trimmed.slice(index + 1).trim();
    }
    return result;
}

function writeEnv(env) {
    const lines = Object.entries(env).map(([key, value]) => `${key}=${value}`);
    fs.writeFileSync(ENV_FILE, lines.length ? `${lines.join("\n")}\n` : "", { mode: 0o600 });
    fs.chmodSync(ENV_FILE, 0o600);
}

function mask(value) {
    if (!value) return "❌ Not set";
    const text = String(value);
    return text.length <= 8 ? "••••••••" : `${text.slice(0, 4)}••••${text.slice(-4)}`;
}

function usage(jid) {
    return sock => sock.sendMessage(jid, { text: t(jid, "owner.env_usage") });
}

module.exports = {
    name: "env",
    description: "Manage API keys securely",
    category: "owner",
    permission: "owner",
    usage: ".env set/status/remove/guide",
    minArgs: 1,

    execute: async (sock, msg, args = []) => {
        const jid = msg?.key?.remoteJid;
        if (!jid) return;
        const action = args[0]?.toLowerCase();
        const env = readEnv();
        if (!action || !["set", "remove", "status", "guide"].includes(action)) {
            return usage(jid)(sock);
        }

        if (action === "status") {
            const lines = [
                t(jid, "owner.env_status_header"),
                "",
                `📰 NewsAPI: ${mask(env.NEWS_API_KEY)}`,
                `🎬 TMDB: ${mask(env.TMDB_API_KEY)}`,
                `🧠 Groq: ${mask(env.GROQ_API_KEY)}`,
                `🎵 Jamendo: ${mask(env.JAMENDO_CLIENT_ID)}`,
                "",
                t(jid, "owner.env_status_footer")
            ];
            return sock.sendMessage(jid, { text: lines.join("\n") });
        }

        if (action === "set") {
            const key = args[1]?.toUpperCase();
            const value = args.slice(2).join(" ").trim();
            if (!KEYS[key]) {
                return sock.sendMessage(jid, { text: t(jid, "owner.env_invalid_key") });
            }
            if (!value) {
                return sock.sendMessage(jid, { text: t(jid, "owner.env_missing_value").replace("{key}", key) });
            }
            env[key] = value;
            writeEnv(env);
            process.env[key] = value;
            return sock.sendMessage(jid, { text: t(jid, "owner.env_saved").replace("{service}", KEYS[key].label) });
        }

        if (action === "remove") {
            const key = args[1]?.toUpperCase();
            if (!KEYS[key]) {
                return sock.sendMessage(jid, { text: t(jid, "owner.env_invalid_key") });
            }
            delete env[key];
            delete process.env[key];
            writeEnv(env);
            return sock.sendMessage(jid, { text: t(jid, "owner.env_removed").replace("{service}", KEYS[key].label) });
        }

        if (action === "guide") {
            const key = args[1]?.toUpperCase();
            if (key === "JAMENDO_CLIENT_ID") {
                return sock.sendMessage(jid, { text: t(jid, "owner.env_jamendo_guide") });
            }
            return sock.sendMessage(jid, { text: t(jid, "owner.env_guides_list") });
        }
    }
};
