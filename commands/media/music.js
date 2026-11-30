const axios = require("axios");
const fs = require("fs");
const os = require("os");
const path = require("path");

const MIN_CONFIDENCE = 0.72;

function normalize(value = "") {
    return String(value)
        .normalize("NFD")
        .replace(/[\\u0300-\\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, " ")
        .trim();
}

function scoreTrack(query, track) {
    const q = normalize(query);
    const title = normalize(track.title);
    const artist = normalize(track.artist?.name);
    const combined = normalize(`${track.title} ${track.artist?.name}`);
    if (!q || !title) return 0;
    if (q === combined || q === normalize(`${track.artist?.name} ${track.title}`)) return 1;
    if (q === title) return 0.96;
    if (q === artist) return 0.82;
    if (combined.includes(q)) return 0.90;
    if (q.includes(title) && title.length > 3) return 0.86;
    const tokens = q.split(" ").filter(Boolean);
    const combinedTokens = new Set(combined.split(" "));
    const titleTokens = new Set(title.split(" "));
    const matched = tokens.filter(token => combinedTokens.has(token)).length;
    const titleMatched = tokens.filter(token => titleTokens.has(token)).length;
    return Math.max(
        matched / tokens.length * 0.75,
        titleMatched / tokens.length * 0.85
    );
}

function formatResults(tracks) {
    return tracks.slice(0, 5).map((track, i) =>
        `${i + 1}. ${track.title} — ${track.artist?.name || "Unknown artist"} (${track.album?.title || "Unknown album"})`
    ).join("\\n");
}

module.exports = {
    name: "music",
    aliases: ["song"],
    description: "Search songs and send a playable preview",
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

        let tempFile;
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
                    text: `Found songs for "${query}", but none currently has a playable preview. Try another spelling or include the artist.`
                });
            }

            const best = ranked[0];
            const runnerUp = ranked[1];
            const confident = best.score >= MIN_CONFIDENCE &&
                (!runnerUp || best.score - runnerUp.score >= 0.06 || best.score >= 0.95);

            if (!confident) {
                return sock.sendMessage(jid, {
                    text: `⚠️ I found several possible matches, but I won't send the wrong song. Add the artist or album to your search.\\n\\n${formatResults(ranked.map(x => x.track))}`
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

            tempFile = path.join(os.tmpdir(), `nexora-music-${Date.now()}-${Math.random().toString(16).slice(2)}.mp3`);
            fs.writeFileSync(tempFile, audio);
            await sock.sendMessage(jid, {
                audio: fs.readFileSync(tempFile),
                mimetype: "audio/mpeg",
                ptt: false,
                fileName: `${track.title}.mp3`,
                caption: `🎵 ${track.title} — ${track.artist.name}\\n💿 ${track.album?.title || "Album unavailable"}\\n⏱️ Preview (up to 30 seconds)\\n🔗 ${track.link}`
            });
        } catch (error) {
            console.error("[MUSIC SEARCH/PLAY] Error:", error.message);
            await sock.sendMessage(jid, {
                text: "Music search or preview playback failed. The preview source may be unavailable; try a more specific artist and song title."
            });
        } finally {
            if (tempFile) {
                try { fs.unlinkSync(tempFile); } catch {}
            }
        }
    }
};
