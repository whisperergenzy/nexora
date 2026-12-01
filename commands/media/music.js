const axios = require("axios");
const MIN_CONFIDENCE = 0.72;

function normalize(value = "") {
    return String(value)
        .normalize("NFD")
        .replace(/\p{Diacritic}/gu, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, " ")
        .trim();
}

function scoreTrack(query, track) {
    const qTokens = normalize(query).split(" ").filter(Boolean);
    const titleTokens = normalize(track.title).split(" ").filter(Boolean);
    const artistTokens = normalize(track.artist?.name).split(" ").filter(Boolean);
    const albumTokens = normalize(track.album?.title).split(" ").filter(Boolean);
    if (!qTokens.length || !titleTokens.length) return 0;

    const qSet = new Set(qTokens);

    const titleMatched = titleTokens.filter(token => qSet.has(token)).length;
    const artistMatched = artistTokens.filter(token => qSet.has(token)).length;
    const titleCoverage = titleMatched / titleTokens.length;
    const artistCoverage = artistTokens.length ? artistMatched / artistTokens.length : 0;
    const titleQueryCoverage = titleTokens.filter(token => qSet.has(token)).length / qTokens.length;
    const hasExactTitle = normalize(query) === normalize(track.title);
    const artistFullySpecified = artistTokens.length > 0 && artistTokens.every(token => qSet.has(token));
    const extraTitleTokens = titleTokens.filter(token => !qSet.has(token)).length;
    const remixPenalty = extraTitleTokens * 0.08;
    const albumMatchesTitle = normalize(track.album?.title) === normalize(track.title);

    // Explicit artist terms should resolve same-title tracks and album variants.
    let score = titleCoverage * 0.48 + titleQueryCoverage * 0.28 + artistCoverage * 0.24;
    if (hasExactTitle) score += 0.16;
    if (artistFullySpecified) score += 0.14;
    if (albumMatchesTitle) score += 0.10;
    score -= remixPenalty;
    return Math.max(0, Math.min(1, score));
}

function formatResults(tracks) {
    return tracks.slice(0, 5).map((track, i) =>
        `${i + 1}. ${track.title} — ${track.artist?.name || "Unknown artist"} (${track.album?.title || "Unknown album"})`
    ).join("\n");
}

module.exports = {
    name: "music",
    aliases: ["song"],
    description: "Search songs, send a preview, and provide full-song listening links",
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
            await sock.sendMessage(jid, { text: `🔎 Searching music: ${query}` });
            const { data } = await axios.get("https://api.deezer.com/search", {
                params: { q: query, limit: 10 },
                timeout: 15000
            });
            const tracks = Array.isArray(data?.data) ? data.data : [];
            if (!tracks.length) {
                return sock.sendMessage(jid, {
                    text: `No matching music found for "${query}". Try adding the artist name.`
                });
            }

            const ranked = tracks
                .filter(track => track.preview && track.title && track.artist?.name)
                .map(track => ({ track, score: scoreTrack(query, track) }))
                .sort((a, b) => b.score - a.score);

            if (!ranked.length) {
                return sock.sendMessage(jid, {
                    text: `Found songs for "${query}", but none currently has a playable preview. Try another spelling or include the artist.\\n\\n${formatResults(tracks)}`
                });
            }

            const best = ranked[0];
            const runnerUp = ranked[1];
            const confident = best.score >= MIN_CONFIDENCE &&
                (!runnerUp || best.score - runnerUp.score >= 0.06);

            if (!confident) {
                return sock.sendMessage(jid, {
                    text: `⚠️ I found several possible matches, but I won't send the wrong song. Add the artist or album to your search.\n\n${formatResults(ranked.map(x => x.track))}`
                });
            }

            const track = best.track;
            const previewUrl = track.preview;
            const response = await axios.get(previewUrl, {
                responseType: "arraybuffer",
                timeout: 25000,
                maxContentLength: 8 * 1024 * 1024,
                maxBodyLength: 8 * 1024 * 1024,
                validateStatus: status => status === 200
            });
            const audio = Buffer.from(response.data);
            if (audio.length < 2048) throw new Error("Preview file was too small to be valid audio.");
            const contentType = String(response.headers["content-type"] || "").toLowerCase();
            if (!contentType.includes("audio") && !(audio[0] === 0xff && (audio[1] & 0xe0) === 0xe0)) {
                throw new Error("Preview source did not return an audio file.");
            }

            await sock.sendMessage(jid, {
                audio,
                mimetype: "audio/mpeg",
                ptt: false,
                fileName: `${track.title}.mp3`
            });
            const fullTrackQuery = encodeURIComponent(`${track.title} ${track.artist.name}`);
            const spotifySearchUrl = `https://open.spotify.com/search/${fullTrackQuery}`;
            const youtubeSearchUrl = `https://www.youtube.com/results?search_query=${fullTrackQuery}`;

            await sock.sendMessage(jid, {
                text: `🎵 ${track.title} — ${track.artist.name}\n💿 ${track.album?.title || "Album unavailable"}\n⏱️ Preview (up to 30 seconds)\n🎧 Full song links:\nSpotify: ${spotifySearchUrl}\nYouTube: ${youtubeSearchUrl}\n🔗 Deezer: ${track.link}`
            });
        } catch (error) {
            console.error("[MUSIC SEARCH/PLAY] Error:", error.message);
            await sock.sendMessage(jid, {
                text: "Music search or preview playback failed. The preview source may be unavailable; try a more specific artist and song title."
            });
        }
    }
};
