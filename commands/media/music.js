const axios = require("axios");

const AUDIUS_API = "https://api.audius.co/v1";
const MIN_CONFIDENCE = 0.68;
const MAX_AUDIO_BYTES = 45 * 1024 * 1024;

function normalize(value = "") {
    return String(value)
        .normalize("NFD")
        .replace(/\p{Diacritic}/gu, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, " ")
        .trim();
}

function cleanMusicTokens(value = "") {
    return normalize(value)
        .replace(/\\b(official|lyric|lyrics|video|audio|visualizer|music|hd|4k|ft|feat|featuring)\\b/g, " ")
        .split(" ")
        .filter(Boolean);
}

function scoreTrack(query, track) {
    const qTokens = cleanMusicTokens(query);
    const titleTokens = cleanMusicTokens(track.title);
    const artistTokens = cleanMusicTokens(track.user?.name || track.artist?.name);
    if (!qTokens.length || !titleTokens.length) return 0;

    const qSet = new Set(qTokens);
    const titleMatched = titleTokens.filter(token => qSet.has(token)).length;
    const artistMatched = artistTokens.filter(token => qSet.has(token)).length;
    const titleCoverage = titleMatched / titleTokens.length;
    const artistCoverage = artistTokens.length ? artistMatched / artistTokens.length : 0;
    const titleQueryCoverage = titleMatched / qTokens.length;
    const exactTitle = normalize(query) === normalize(track.title) || normalize(query).includes(normalize(track.title));
    const artistSpecified = artistTokens.length > 0 && artistTokens.every(token => qSet.has(token));
    const extraTitleTokens = titleTokens.filter(token => !qSet.has(token)).length;

    let score = titleCoverage * 0.52 + titleQueryCoverage * 0.28 + artistCoverage * 0.20;
    if (exactTitle) score += 0.12;
    if (artistSpecified) score += 0.12;
    score -= extraTitleTokens * 0.055;
    return Math.max(0, Math.min(1, score));
}

function formatResults(tracks) {
    return tracks.slice(0, 5).map((track, i) =>
        `${i + 1}. ${track.title} — ${track.user?.name || track.artist?.name || "Unknown artist"}`
    ).join("\n");
}

function safeFilename(value = "track") {
    return String(value).replace(/[\\/:*?"<>|]+/g, "_").slice(0, 100) || "track";
}

module.exports = {
    name: "music",
    aliases: ["song"],
    description: "Search and send full downloadable tracks from Audius",
    category: "media",
    permission: "sudo",
    usage: ".music <song title and artist>",
    minArgs: 1,

    execute: async (sock, msg, args = []) => {
        const jid = msg.key.remoteJid;
        const query = args.join(" ").trim();
        if (!query) {
            return sock.sendMessage(jid, { text: "Usage: .music <song title and artist>" });
        }

        try {
            await sock.sendMessage(jid, { text: `🔎 Searching Audius for downloadable full tracks: ${query}` });
            const headers = process.env.AUDIUS_API_KEY
                ? { "x-api-key": process.env.AUDIUS_API_KEY }
                : {};
            const { data } = await axios.get(`${AUDIUS_API}/tracks/search`, {
                params: { query, limit: 15, only_downloadable: "true" },
                headers,
                timeout: 20000
            });
            const tracks = Array.isArray(data?.data) ? data.data : [];
            const candidates = tracks.filter(track =>
                track?.id && track.title && (track.user?.name || track.artist?.name)
            );

            // Audius may return the same upload more than once. Collapse identical
            // title/uploader/duration entries so duplicates do not trigger ambiguity.
            const uniqueCandidates = [];
            const seenTracks = new Set();
            for (const track of candidates) {
                const key = [
                    normalize(track.title),
                    normalize(track.user?.name || track.artist?.name),
                    Math.round(Number(track.duration || 0))
                ].join("|");
                if (seenTracks.has(key)) continue;
                seenTracks.add(key);
                uniqueCandidates.push(track);
            }

            if (!candidates.length) {
                return sock.sendMessage(jid, {
                    text: `No downloadable full tracks found for "${query}" on Audius. Try a different query.`
                });
            }

            const ranked = uniqueCandidates
                .map(track => ({ track, score: scoreTrack(query, track) }))
                .sort((a, b) => b.score - a.score);

            const best = ranked[0];
            const runnerUp = ranked[1];
            const confident = best.score >= MIN_CONFIDENCE &&
                (!runnerUp || best.score - runnerUp.score >= 0.045);

            if (!confident) {
                return sock.sendMessage(jid, {
                    text: `⚠️ Multiple possible Audius matches. Add the artist or album so I don't send the wrong track.\n\n${formatResults(ranked.map(x => x.track))}`
                });
            }

            const track = best.track;
            const downloadUrl = `${AUDIUS_API}/tracks/${encodeURIComponent(track.id)}/download`;
            const downloadResponse = await axios.get(downloadUrl, {
                responseType: "arraybuffer",
                headers,
                timeout: 60000,
                maxContentLength: MAX_AUDIO_BYTES,
                maxBodyLength: MAX_AUDIO_BYTES,
                validateStatus: status => status === 200
            });
            const audio = Buffer.from(downloadResponse.data);
            if (audio.length < 2048) throw new Error("Downloaded track was too small to be valid audio.");

            const contentType = String(downloadResponse.headers["content-type"] || "").toLowerCase();
            const isAudio = contentType.includes("audio") || contentType.includes("octet-stream") ||
                (audio[0] === 0xff && (audio[1] & 0xe0) === 0xe0) ||
                (audio[0] === 0x49 && audio[1] === 0x44 && audio[2] === 0x33); // ID3
            if (!isAudio) throw new Error(`Audius download endpoint returned non-audio content: ${contentType}`);

            const extension = contentType.includes("ogg") ? "ogg" :
                contentType.includes("wav") ? "wav" :
                contentType.includes("mp4") ? "m4a" : "mp3";
            const artist = track.user?.name || track.artist?.name || "Unknown artist";
            const album = track.album?.name || track.album?.title || "Album unavailable";
            const filename = safeFilename(`${track.title} - ${artist}`) + `.${extension}`;

            await sock.sendMessage(jid, {
                audio,
                mimetype: contentType.includes("ogg") ? "audio/ogg" :
                    contentType.includes("wav") ? "audio/wav" :
                    contentType.includes("mp4") ? "audio/mp4" : "audio/mpeg",
                ptt: false,
                fileName: filename
            });
            await sock.sendMessage(jid, {
                text: `🎵 ${track.title} — ${artist}\n💿 ${album}\n⏱️ Full track (${Math.round(Number(track.duration || 0) / 60)}:${String(Math.round(Number(track.duration || 0) % 60)).padStart(2, "0")})\n📥 Source: Audius`
            });
        } catch (error) {
            console.error("[MUSIC SEARCH/DOWNLOAD] Error:", error.message);
            await sock.sendMessage(jid, {
                text: "Full-track search or download failed. Audius may not have a downloadable track for this query, or the file may exceed WhatsApp's supported upload size."
            });
        }
    }
};
