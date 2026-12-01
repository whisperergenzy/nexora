const axios = require("axios");

const AUDIUS_API = "https://api.audius.co/v1";
const JAMENDO_API = "https://api.jamendo.com/v3.0/tracks/";
const MIN_CONFIDENCE = 0.62;
const MAX_AUDIO_BYTES = 45 * 1024 * 1024;

function normalize(value = "") {
    return String(value)
        .normalize("NFD")
        .replace(/\p{Diacritic}/gu, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, " ")
        .trim();
}

function cleanTokens(value = "") {
    return normalize(value)
        .replace(/\b(official|lyric|lyrics|video|audio|visualizer|music|hd|4k|ft|feat|featuring)\b/g, " ")
        .split(" ")
        .filter(Boolean);
}

function searchVariants(query = "") {
    const words = String(query).trim().split(/\\s+/).filter(Boolean);
    const variants = [String(query).trim()];
    if (words.length >= 3) variants.push(words.slice(0, -1).join(" "));
    if (words.length >= 2) variants.push(words.slice(1).join(" "));
    return [...new Set(variants)].filter(Boolean);
}

function scoreTrack(query, title, artist) {
    const qTokens = cleanTokens(query);
    const titleTokens = cleanTokens(title);
    const artistTokens = cleanTokens(artist);
    if (!qTokens.length || !titleTokens.length) return 0;
    const qSet = new Set(qTokens);
    const titleMatched = titleTokens.filter(t => qSet.has(t)).length;
    const artistMatched = artistTokens.filter(t => qSet.has(t)).length;
    let score = (titleMatched / titleTokens.length) * 0.58 +
        (titleMatched / qTokens.length) * 0.22 +
        (artistTokens.length ? artistMatched / artistTokens.length : 0) * 0.20;
    if (normalize(title) === normalize(query)) score += 0.12;
    if (artistTokens.length && artistTokens.every(t => qSet.has(t))) score += 0.12;
    score -= titleTokens.filter(t => !qSet.has(t)).length * 0.05;
    return Math.max(0, Math.min(1, score));
}

function safeFilename(value = "track") {
    return String(value).replace(/[\\/:*?"<>|]+/g, "_").slice(0, 100) || "track";
}

async function downloadAudio(url, headers = {}) {
    const response = await axios.get(url, {
        responseType: "arraybuffer",
        headers,
        timeout: 60000,
        maxContentLength: MAX_AUDIO_BYTES,
        maxBodyLength: MAX_AUDIO_BYTES,
        validateStatus: status => status === 200
    });
    const audio = Buffer.from(response.data);
    if (audio.length < 2048) throw new Error("Audio payload too small");
    const contentType = String(response.headers["content-type"] || "").toLowerCase();
    const isAudio = contentType.includes("audio") || contentType.includes("octet-stream") ||
        (audio[0] === 0xff && (audio[1] & 0xe0) === 0xe0) ||
        (audio[0] === 0x49 && audio[1] === 0x44 && audio[2] === 0x33);
    if (!isAudio) throw new Error("Source returned non-audio content");
    return { audio, contentType };
}

function getMimeAndExtension(contentType = "") {
    const type = contentType.toLowerCase();
    if (type.includes("ogg")) return { mimetype: "audio/ogg", extension: "ogg" };
    if (type.includes("wav")) return { mimetype: "audio/wav", extension: "wav" };
    if (type.includes("mp4")) return { mimetype: "audio/mp4", extension: "m4a" };
    return { mimetype: "audio/mpeg", extension: "mp3" };
}

async function findAudius(query, headers) {
    const { data } = await axios.get(`${AUDIUS_API}/tracks/search`, {
        params: { query, limit: 15, only_downloadable: "true" },
        headers, timeout: 20000
    });
    const tracks = Array.isArray(data?.data) ? data.data : [];
    const deduped = [];
    const seen = new Set();
    for (const track of tracks) {
        const artist = track.user?.name || track.artist?.name || "";
        if (!track?.id || !track.title || !artist) continue;
        const key = [normalize(track.title), normalize(artist), Math.round(Number(track.duration || 0))].join("|");
        if (seen.has(key)) continue;
        seen.add(key);
        deduped.push(track);
    }
    const ranked = deduped.map(track => ({
        track,
        artist: track.user?.name || track.artist?.name || "Unknown artist",
        score: scoreTrack(query, track.title, track.user?.name || track.artist?.name)
    })).sort((a, b) => b.score - a.score);
    if (!ranked.length) throw new Error("Audius returned no downloadable candidates");
    if (ranked[0].score < MIN_CONFIDENCE ||
        (ranked[1] && ranked[0].score - ranked[1].score < 0.04)) {
        throw new Error("Audius results were ambiguous");
    }
    const selected = ranked[0];
    const file = await downloadAudio(`${AUDIUS_API}/tracks/${encodeURIComponent(selected.track.id)}/download`, headers);
    return {
        ...file,
        title: selected.track.title,
        artist: selected.artist,
        album: selected.track.album?.name || selected.track.album?.title || "Album unavailable",
        duration: Number(selected.track.duration || 0),
        source: "Audius"
    };
}

async function findJamendo(query) {
    const clientId = process.env.JAMENDO_CLIENT_ID;
    if (!clientId) throw new Error("Jamendo fallback skipped: JAMENDO_CLIENT_ID not configured");
    const { data } = await axios.get(JAMENDO_API, {
        params: {
            client_id: clientId,
            format: "json",
            search: query,
            audiodownload_allowed: true,
            audioformat: "mp32",
            limit: 20
        },
        timeout: 20000
    });
    const tracks = Array.isArray(data?.results) ? data.results : [];
    const ranked = tracks
        .filter(t => t.audiodownload_allowed === true || t.audiodownload_allowed === "true")
        .filter(t => t.audiodownload && t.name && t.artist_name)
        .map(t => ({ track: t, score: scoreTrack(query, t.name, t.artist_name) }))
        .sort((a, b) => b.score - a.score);
    if (!ranked.length || ranked[0].score < MIN_CONFIDENCE) {
        throw new Error("Jamendo has no permitted downloadable match");
    }
    const selected = ranked[0].track;
    const file = await downloadAudio(selected.audiodownload);
    return {
        ...file,
        title: selected.name,
        artist: selected.artist_name,
        album: selected.album_name || "Album unavailable",
        duration: Number(selected.duration || 0),
        source: "Jamendo"
    };
}

async function findInternetArchive(query) {
    // Restrict search to items declaring a Creative Commons or public-domain license.
    // Search broadly first; enforce licensing after metadata is retrieved so Archive query syntax does not hide valid candidates.
    const searchQuery = `mediatype:audio AND (${query})`;
    const { data } = await axios.get("https://archive.org/advancedsearch.php", {
        params: {
            q: searchQuery,
            fl: ["identifier", "title", "creator", "licenseurl", "rights"],
            rows: 15,
            page: 1,
            output: "json"
        },
        timeout: 20000
    });
    const docs = Array.isArray(data?.response?.docs) ? data.response.docs : [];
    const ranked = docs.map(item => {
        const creator = Array.isArray(item.creator) ? item.creator.join(" ") : (item.creator || "");
        const license = String(item.licenseurl || "");
        const rights = String(item.rights || "");
        const allowed = /creativecommons\.org\/(?:licenses|publicdomain)|creativecommons\.org\/publicdomain/i.test(license) ||
            /public domain|creative commons/i.test(rights);
        return { item, creator, allowed, score: scoreTrack(query, item.title || "", creator) };
    }).filter(x => x.allowed && x.item.identifier && x.score >= MIN_CONFIDENCE)
      .sort((a,b) => b.score - a.score);
    if (!ranked.length) throw new Error("Internet Archive found no clearly licensed match");
    if (ranked[1] && ranked[0].score - ranked[1].score < 0.04) throw new Error("Internet Archive results ambiguous");

    const selected = ranked[0].item;
    const { data: metadata } = await axios.get(`https://archive.org/metadata/${encodeURIComponent(selected.identifier)}`, { timeout: 20000 });
    const files = Array.isArray(metadata?.files) ? metadata.files : [];
    const audioFiles = files.filter(f => {
        const name = String(f.name || "").toLowerCase();
        return /\.(mp3|ogg|wav|m4a|flac)$/.test(name) && Number(f.size || 0) > 2048 &&
            Number(f.size || 0) <= MAX_AUDIO_BYTES;
    }).sort((a,b) => {
        const aMp3 = /\.mp3$/i.test(a.name) ? 1 : 0;
        const bMp3 = /\.mp3$/i.test(b.name) ? 1 : 0;
        return bMp3-aMp3;
    });
    if (!audioFiles.length) throw new Error("Internet Archive item has no supported downloadable audio file within size limit");
    const file = audioFiles[0];
    const url = `https://archive.org/download/${encodeURIComponent(selected.identifier)}/${file.name.split("/").map(encodeURIComponent).join("/")}`;
    const downloaded = await downloadAudio(url);
    return {
        ...downloaded,
        title: selected.title || query,
        artist: ranked[0].creator || "Unknown artist",
        album: "Internet Archive",
        duration: 0,
        source: "Internet Archive"
    };
}

async function findWikimediaCommons(query) {
    const headers = { "User-Agent": "NexoraWhatsAppBot/1.0 (music search)" };
    const { data } = await axios.get("https://commons.wikimedia.org/w/api.php", {
        params: { action: "query", list: "search", srsearch: `filetype:audio ${query}`, srnamespace: 6, srlimit: 25, format: "json" },
        headers, timeout: 20000
    });
    const pages = Array.isArray(data?.query?.search) ? data.query.search : [];
    if (!pages.length) throw new Error("Wikimedia Commons returned no audio files");
    const { data: details } = await axios.get("https://commons.wikimedia.org/w/api.php", {
        params: { action: "query", titles: pages.map(p => p.title).filter(Boolean).join("|"), prop: "imageinfo", iiprop: "url|size|mime|extmetadata", format: "json" },
        headers, timeout: 20000
    });
    const strip = value => String(value || "").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
    const candidates = Object.values(details?.query?.pages || {}).map(page => {
        const info = page.imageinfo?.[0], metadata = info?.extmetadata;
        if (!info?.url || !metadata) return null;
        const url = String(info.url), mime = String(info.mime || "").toLowerCase();
        if (!/^https?:\/\//i.test(url) || !mime.startsWith("audio/")) return null;
        if (Number(info.size || 0) <= 2048 || Number(info.size || 0) > MAX_AUDIO_BYTES) return null;
        const license = strip(metadata.LicenseShortName?.value || metadata.License?.value || "");
        const licenseUrl = String(metadata.LicenseUrl?.value || "");
        if (!/(creativecommons\.org|public domain|publicdomain|\bCC0\b|\bCC BY\b)/i.test(`${license} ${licenseUrl}`)) return null;
        const title = strip(metadata.ObjectName?.value || page.title.replace(/^File:/i, ""));
        const artist = strip(metadata.Artist?.value || metadata.Author?.value || "");
        return { info, title, artist: artist || "Unknown artist", license, licenseUrl, score: scoreTrack(query, title, artist) };
    }).filter(Boolean).sort((a, b) => b.score - a.score);
    if (!candidates.length || candidates[0].score < MIN_CONFIDENCE) throw new Error("Wikimedia Commons has no clearly licensed downloadable audio match");
    if (candidates[1] && candidates[0].score - candidates[1].score < 0.04) throw new Error("Wikimedia Commons results were ambiguous");
    const selected = candidates[0], file = await downloadAudio(selected.info.url, headers);
    return { ...file, title: selected.title || query, artist: selected.artist, album: "Wikimedia Commons", duration: 0, source: "Wikimedia Commons", license: selected.license || "Free license / public domain", licenseUrl: selected.licenseUrl, attribution: selected.artist };
}

module.exports = {
    name: "music",
    aliases: ["song"],
    description: "Search multiple catalogs and send permitted full-track downloads",
    category: "media",
    permission: "sudo",
    usage: ".music <song title and artist>",
    minArgs: 0,

    execute: async (sock, msg, args = []) => {
        const jid = msg.key.remoteJid;
        const query = args.join(" ").trim();
        if (!query) return sock.sendMessage(jid, { text: "Usage: .music <song title and artist>" });

        await sock.sendMessage(jid, { text: `🔎 Searching music catalogs: ${query}` });
        const sources = [
            { name: "Audius", run: () => findAudius(query, process.env.AUDIUS_API_KEY ? { "x-api-key": process.env.AUDIUS_API_KEY } : {}) },
            { name: "Jamendo", run: () => findJamendo(query) },
            { name: "Internet Archive", run: () => findInternetArchive(query) },
            { name: "Wikimedia Commons", run: () => findWikimediaCommons(query) }
        ];
        let result;
        const failures = [];
        for (const source of sources) {
            try {
                await sock.sendMessage(jid, { text: `🔄 Trying ${source.name} (up to 15 seconds)...` });
                // Each provider gets a real search/analysis window; slow sources time out and the next is tried.
                let timeoutId;
                const providerResult = await Promise.race([
                    source.run(),
                    new Promise((_, reject) => {
                        timeoutId = setTimeout(() => reject(new Error("Provider exceeded 15-second search limit")), 15000);
                    })
                ]).finally(() => clearTimeout(timeoutId));
                result = providerResult;
                break;
            } catch (error) {
                failures.push(`${source.name}: ${error.message}`);
                console.warn(`[MUSIC] ${source.name} failed:`, error.message);
            }
        }

        if (!result) {
            const encoded = encodeURIComponent(query);
            const links = [
                ["YouTube", `https://www.youtube.com/results?search_query=${encoded}`],
                ["SoundCloud", `https://soundcloud.com/search/sounds?q=${encoded}`],
                ["Audius", `https://audius.co/search/${encoded}`],
                ["Jamendo", `https://www.jamendo.com/search?q=${encoded}`],
                ["Internet Archive", `https://archive.org/search?query=${encoded}`],
                ["Wikimedia Commons", `https://commons.wikimedia.org/w/index.php?search=${encoded}+filetype%3Aaudio`]
            ];
            const shortFailures = failures.map(message => message.replace(/Request failed with status code \d+/g, "Provider request failed"));
            const linkText = links.map(([name, url]) => `• ${name}: ${url}`).join("\n");
            return sock.sendMessage(jid, {
                text: `❌ No permitted downloadable full track was found.\n\nTry searching these catalogs manually:\n${linkText}\n\nProvider status:\n${shortFailures.join("\n")}`
            });
        }
        try {
            const { mimetype, extension } = getMimeAndExtension(result.contentType);
            await sock.sendMessage(jid, {
                audio: result.audio,
                mimetype,
                ptt: false,
                fileName: `${safeFilename(`${result.title} - ${result.artist}`)}.${extension}`
            });
            const minutes = Math.floor(result.duration / 60);
            const seconds = Math.round(result.duration % 60).toString().padStart(2, "0");
            await sock.sendMessage(jid, {
                text: `🎵 ${result.title} — ${result.artist}\n💿 ${result.album}\n⏱️ Full track (${minutes}:${seconds})\n📥 Source: ${result.source}${result.license ? `\n⚖️ License: ${result.license}${result.licenseUrl ? ` — ${result.licenseUrl}` : ""}` : ""}`
            });
        } catch (error) {
            console.error("[MUSIC SEND] Failed to send track:", error.message);
            await sock.sendMessage(jid, { text: "Found a full track, but WhatsApp couldn't send it. The audio may be too large or in an unsupported format." });
        }
    }
};
