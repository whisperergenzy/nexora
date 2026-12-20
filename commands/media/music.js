const music = require("../../lib/music");
const { t } = require("../../lib/lang");

const PICK_WINDOW_MS = 5 * 60 * 1000;
const MAX_PENDING_CHATS = 100;

// The last result list of each chat, so ".music 3" can pick from it.
const pending = new Map();
// Chats that are downloading right now.
const busy = new Set();

function fill(template, values) {
    return Object.entries(values).reduce(
        (text, [key, value]) => text.replaceAll("{" + key + "}", String(value)),
        template
    );
}

// Keeps WhatsApp formatting characters in catalog text from breaking the layout.
const plain = text => String(text ?? "").replace(/[*_~\u0060]/g, "").replace(/\s+/g, " ").trim();

function remember(jid, query, results) {
    const now = Date.now();
    for (const [key, entry] of pending) {
        if (entry.expires <= now) pending.delete(key);
    }
    while (pending.size >= MAX_PENDING_CHATS) pending.delete(pending.keys().next().value);
    pending.set(jid, { query, results, expires: now + PICK_WINDOW_MS });
}

function licenseText(result) {
    if (result.licenseKind === "artist" && !result.license) return t("media.music_license_artist");
    return result.license;
}

function listText(query, results) {
    const lines = results.map((result, index) => {
        const meta = [
            "📥 " + result.source,
            music.formatDuration(result.duration) ? "⏱ " + music.formatDuration(result.duration) : "",
            licenseText(result) ? "⚖️ " + licenseText(result) : ""
        ].filter(Boolean).join(" · ");

        return fill(t("media.music_item"), {
            index: index + 1,
            title: plain(result.title) || "?",
            artist: plain(result.artist) || t("media.music_unknown_artist"),
            meta
        });
    });

    return [
        fill(t("media.music_results_header"), { query: plain(query), count: results.length }),
        "",
        lines.join("\n\n"),
        "",
        fill(t("media.music_footer"), { minutes: PICK_WINDOW_MS / 60000 })
    ].join("\n");
}

function noResultsText(query, status) {
    const encoded = encodeURIComponent(query);
    const links = [
        ["Audius", `https://audius.co/search/${encoded}`],
        ["Jamendo", `https://www.jamendo.com/search?q=${encoded}`],
        ["Internet Archive", `https://archive.org/search?query=${encoded}`],
        ["Wikimedia Commons", `https://commons.wikimedia.org/w/index.php?search=${encoded}+filetype%3Aaudio`],
        ["ccMixter", `https://ccmixter.org/search?searchp=${encoded}`]
    ].map(([name, url]) => `• ${name}: ${url}`).join("\n");

    const lines = status.map(entry => {
        if (entry.state === "ok") return fill(t("media.music_status_ok"), { source: entry.source, count: entry.count });
        if (entry.state === "skipped") return fill(t("media.music_status_skipped"), { source: entry.source });
        return fill(t("media.music_status_error"), { source: entry.source });
    }).join("\n");

    return fill(t("media.music_none"), { links, status: lines });
}

function infoText(result) {
    const lines = [
        fill(t("media.music_info"), {
            title: plain(result.title) || "?",
            artist: plain(result.artist) || t("media.music_unknown_artist")
        })
    ];
    if (result.album) lines.push("💿 " + plain(result.album));
    if (music.formatDuration(result.duration)) lines.push("⏱ " + music.formatDuration(result.duration));
    lines.push("📥 " + result.source);
    const license = licenseText(result);
    if (license) lines.push("⚖️ " + license + (result.licenseUrl ? " — " + result.licenseUrl : ""));
    return lines.join("\n");
}

async function sendTrack(sock, jid, result) {
    let file;
    try {
        file = await music.download(result);
    } catch (error) {
        console.warn("[MUSIC] Download failed:", result.source, error.message);
        return sock.sendMessage(jid, { text: t("media.music_download_failed") });
    }

    try {
        const { mimetype, extension, asDocument } = music.getMimeAndExtension(file.contentType, file.name);
        const fileName = `${music.safeFilename(`${plain(result.title)} - ${plain(result.artist) || "music"}`)}.${extension}`;

        await sock.sendMessage(
            jid,
            asDocument
                ? { document: file.audio, mimetype, fileName }
                : { audio: file.audio, mimetype, ptt: false, fileName }
        );
        await sock.sendMessage(jid, { text: infoText(result) });
    } catch (error) {
        console.error("[MUSIC] Send failed:", error.message);
        await sock.sendMessage(jid, { text: t("media.music_send_failed") });
    }
}

module.exports = {
    name: "music",
    aliases: ["song"],
    description: "Search free, permitted music catalogs and send the track you pick",
    category: "media",
    permission: "sudo",
    usage: ".music <song title and artist> | .music <n>",
    minArgs: 0,

    execute: async (sock, msg, args = []) => {
        const jid = msg.key.remoteJid;
        const query = args.join(" ").trim();

        if (!query) return sock.sendMessage(jid, { text: t("media.music_usage") });

        // ".music 3": pick a result from the last list of this chat.
        const list = pending.get(jid);
        if (/^\d{1,2}$/.test(query) && list && list.expires > Date.now()) {
            const number = Number(query);
            if (number < 1 || number > list.results.length) {
                return sock.sendMessage(jid, {
                    text: fill(t("media.music_pick_invalid"), { max: list.results.length })
                });
            }
            if (busy.has(jid)) return sock.sendMessage(jid, { text: t("media.music_busy") });

            const chosen = list.results[number - 1];
            busy.add(jid);
            try {
                await sock.sendMessage(jid, {
                    text: fill(t("media.music_downloading"), { title: plain(chosen.title), source: chosen.source })
                });
                return await sendTrack(sock, jid, chosen);
            } finally {
                busy.delete(jid);
            }
        }

        if (/^\d{1,2}$/.test(query)) {
            return sock.sendMessage(jid, { text: t("media.music_pick_none") });
        }

        await sock.sendMessage(jid, { text: fill(t("media.music_searching"), { query: plain(query) }) });

        const { results, status } = await music.searchAll(query);
        if (!results.length) {
            pending.delete(jid);
            return sock.sendMessage(jid, { text: noResultsText(query, status) });
        }

        remember(jid, query, results);
        return sock.sendMessage(jid, { text: listText(query, results) });
    }
};
