// axios is loaded when a request is made, so the parsing helpers work (and are tested) without it.
const axios = { get: (...args) => require("axios").get(...args) };

// Catalogs that allow free, legal downloads. Nothing here touches YouTube,
// Spotify or any other service whose terms forbid saving the audio.
const AUDIUS_API = "https://api.audius.co/v1";
const JAMENDO_API = "https://api.jamendo.com/v3.0/tracks/";
const ARCHIVE_SEARCH = "https://archive.org/advancedsearch.php";
const ARCHIVE_META = "https://archive.org/metadata/";
const ARCHIVE_DOWNLOAD = "https://archive.org/download/";
const COMMONS_API = "https://commons.wikimedia.org/w/api.php";
const CCMIXTER_API = "https://ccmixter.org/api/query";

const APP_NAME = "NEXORA";
const USER_AGENT = "NexoraWhatsAppBot/1.0 (free music search)";
const MAX_AUDIO_BYTES = 45 * 1024 * 1024;
const MIN_AUDIO_BYTES = 2048;
const SEARCH_TIMEOUT_MS = 12000;
const DOWNLOAD_TIMEOUT_MS = 90000;
const MAX_RESULTS = 10;
const MAX_PER_SOURCE = 4;
const MIN_SCORE = 0.12;
// A result must contain at least this share of the typed words, so one shared word
// ("story") does not make an unrelated track look like a match.
const MIN_COVERAGE = 0.75;
const AUDIO_EXT = /\.(mp3|ogg|oga|opus|wav|m4a|flac)$/i;

// ---------- text helpers ----------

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

// 0..1: how well a track matches what the user typed (title words and artist words).
function scoreTrack(query, title, artist = "") {
    const qTokens = cleanTokens(query);
    const titleTokens = cleanTokens(title);
    const artistTokens = cleanTokens(artist);
    if (!qTokens.length || !titleTokens.length) return 0;
    const qSet = new Set(qTokens);
    const titleMatched = titleTokens.filter(token => qSet.has(token)).length;
    const artistMatched = artistTokens.filter(token => qSet.has(token)).length;
    let score =
        (titleMatched / titleTokens.length) * 0.58 +
        (titleMatched / qTokens.length) * 0.22 +
        (artistTokens.length ? artistMatched / artistTokens.length : 0) * 0.20;
    if (normalize(title) === normalize(query)) score += 0.12;
    if (artistTokens.length && artistTokens.every(token => qSet.has(token))) score += 0.12;
    return Math.max(0, Math.min(1, score));
}

// Share of the words the user typed that appear in the title or artist (0..1).
// One-letter words ("p" in "p-square") are ignored when there are longer ones.
function queryCoverage(query, title, artist = "") {
    let words = cleanTokens(query);
    if (words.some(word => word.length > 1)) words = words.filter(word => word.length > 1);
    if (!words.length) return 0;
    const have = [...cleanTokens(title), ...cleanTokens(artist)];
    const matches = word => have.some(token =>
        token === word || (word.length >= 4 && token.length >= 4 && (token.startsWith(word) || word.startsWith(token))));
    return words.filter(matches).length / words.length;
}

// Relevance fields that every search result carries.
const rate = (query, title, artist = "") => ({
    score: scoreTrack(query, title, artist),
    coverage: queryCoverage(query, title, artist)
});

function safeFilename(value = "track") {
    return String(value).replace(/[\\/:*?\u0022<>|\u0000-\u001f]+/g, "_").trim().slice(0, 100) || "track";
}

function stripHtml(value) {
    return String(value || "")
        .replace(/<[^>]*>/g, " ")
        .replace(/&nbsp;/g, " ")
        .replace(/&amp;/g, "&")
        .replace(/&quot;/g, "\u0022")
        .replace(/&#0?39;/g, "'")
        .replace(/\s+/g, " ")
        .trim();
}

function formatDuration(seconds) {
    const total = Math.round(Number(seconds) || 0);
    if (total <= 0) return "";
    const minutes = Math.floor(total / 60);
    return `${minutes}:${String(total % 60).padStart(2, "0")}`;
}

// "https://creativecommons.org/licenses/by-nc-sa/3.0/" -> "CC BY-NC-SA 3.0"
function licenseLabel(url = "", fallback = "") {
    const text = String(url || "");
    const licenses = /creativecommons\.org\/licenses\/([a-z-]+)\/?([0-9.]*)/i.exec(text);
    if (licenses) return `CC ${licenses[1].toUpperCase()}${licenses[2] ? " " + licenses[2] : ""}`;
    if (/creativecommons\.org\/publicdomain\/zero/i.test(text)) return "CC0";
    if (/creativecommons\.org\/publicdomain/i.test(text)) return "Public domain";
    return String(fallback || "").trim();
}

function isFreeLicense(...values) {
    return /(creativecommons\.org|public ?domain|\bCC0\b|\bCC[ -]BY\b)/i.test(values.filter(Boolean).join(" "));
}

function getMimeAndExtension(contentType = "", name = "") {
    const type = String(contentType).toLowerCase();
    const ext = (AUDIO_EXT.exec(String(name).split("?")[0]) || [])[1]?.toLowerCase() || "";
    if (type.includes("flac") || ext === "flac") return { mimetype: "audio/flac", extension: "flac", asDocument: true };
    if (type.includes("ogg") || ext === "ogg" || ext === "oga" || ext === "opus") return { mimetype: "audio/ogg", extension: ext === "opus" ? "opus" : "ogg", asDocument: false };
    if (type.includes("wav") || ext === "wav") return { mimetype: "audio/wav", extension: "wav", asDocument: false };
    if (type.includes("mp4") || type.includes("m4a") || type.includes("aac") || ext === "m4a") return { mimetype: "audio/mp4", extension: "m4a", asDocument: false };
    return { mimetype: "audio/mpeg", extension: "mp3", asDocument: false };
}

function parseClock(value) {
    const parts = String(value || "").split(":").map(Number);
    if (!parts.length || parts.some(part => !Number.isFinite(part))) return 0;
    return parts.reduce((total, part) => total * 60 + part, 0);
}

// ---------- parsing (pure, unit-tested) ----------

function parseAudius(data, query) {
    const tracks = Array.isArray(data?.data) ? data.data : [];
    return tracks
        .filter(track => track?.id && track.title && (track.user?.name || track.artist?.name))
        .filter(track => track.is_streamable !== false)
        // Only tracks whose artist enabled free downloads (the search filter alone is not reliable).
        .filter(track => track.is_downloadable === true && !track.is_download_gated && track.access?.download !== false)
        .map(track => {
            const artist = track.user?.name || track.artist?.name;
            return {
                source: "Audius",
                title: stripHtml(track.title),
                artist: stripHtml(artist),
                album: stripHtml(track.album?.name || track.album?.title || ""),
                duration: Number(track.duration || 0),
                license: "",
                licenseKind: "artist",
                licenseUrl: "",
                download: { type: "audius", id: String(track.id) },
                ...rate(query, track.title, artist)
            };
        });
}

function parseJamendo(data, query) {
    const tracks = Array.isArray(data?.results) ? data.results : [];
    return tracks
        .filter(track => track.audiodownload_allowed === true || track.audiodownload_allowed === "true")
        .filter(track => track.audiodownload && track.name && track.artist_name)
        .map(track => ({
            source: "Jamendo",
            title: stripHtml(track.name),
            artist: stripHtml(track.artist_name),
            album: stripHtml(track.album_name || ""),
            duration: Number(track.duration || 0),
            license: licenseLabel(track.license_ccurl, "Creative Commons"),
            licenseKind: "cc",
            licenseUrl: String(track.license_ccurl || ""),
            download: { type: "url", url: String(track.audiodownload) },
            ...rate(query, track.name, track.artist_name)
        }));
}

function parseArchiveDocs(data, query) {
    const docs = Array.isArray(data?.response?.docs) ? data.response.docs : [];
    return docs
        .map(item => {
            const creator = Array.isArray(item.creator) ? item.creator.join(", ") : String(item.creator || "");
            const title = Array.isArray(item.title) ? item.title[0] : String(item.title || "");
            const licenseUrl = Array.isArray(item.licenseurl) ? item.licenseurl[0] : String(item.licenseurl || "");
            const rights = Array.isArray(item.rights) ? item.rights.join(" ") : String(item.rights || "");
            return { item, creator, title, licenseUrl, rights };
        })
        .filter(entry => entry.item.identifier && entry.title && isFreeLicense(entry.licenseUrl, entry.rights))
        .map(entry => ({
            source: "Internet Archive",
            title: stripHtml(entry.title),
            artist: stripHtml(entry.creator),
            album: "",
            duration: 0,
            license: licenseLabel(entry.licenseUrl, /public domain/i.test(entry.rights) ? "Public domain" : "Creative Commons"),
            licenseKind: "cc",
            licenseUrl: entry.licenseUrl,
            download: { type: "archive", identifier: String(entry.item.identifier), query },
            ...rate(query, entry.title, entry.creator)
        }));
}

// Picks the audio file of an Internet Archive item that best matches the query.
function pickArchiveFile(files, query) {
    const candidates = (Array.isArray(files) ? files : [])
        .filter(file => AUDIO_EXT.test(String(file.name || "")))
        .filter(file => {
            const size = Number(file.size || 0);
            return size > MIN_AUDIO_BYTES && size <= MAX_AUDIO_BYTES;
        });
    if (!candidates.length) return null;
    const rank = file => {
        const name = String(file.name).toLowerCase();
        const format = name.endsWith(".mp3") ? 3 : name.endsWith(".ogg") || name.endsWith(".oga") ? 2 : 1;
        const base = name.split("/").pop().replace(/\.[a-z0-9]+$/, "");
        return scoreTrack(query, base) * 10 + format;
    };
    return candidates.slice().sort((a, b) => rank(b) - rank(a))[0];
}

function parseCommons(searchData, detailData, query) {
    const pages = Object.values(detailData?.query?.pages || {});
    return pages
        .map(page => {
            const info = page.imageinfo?.[0];
            const metadata = info?.extmetadata;
            if (!info?.url || !metadata) return null;
            const url = String(info.url);
            const mime = String(info.mime || "").toLowerCase();
            if (!/^https?:\/\//i.test(url) || !mime.startsWith("audio/")) return null;
            const size = Number(info.size || 0);
            if (size <= MIN_AUDIO_BYTES || size > MAX_AUDIO_BYTES) return null;
            const license = stripHtml(metadata.LicenseShortName?.value || metadata.License?.value || "");
            const licenseUrl = String(metadata.LicenseUrl?.value || "");
            if (!isFreeLicense(license, licenseUrl)) return null;
            const title = stripHtml(metadata.ObjectName?.value || String(page.title || "").replace(/^File:/i, "").replace(AUDIO_EXT, ""));
            const artist = stripHtml(metadata.Artist?.value || metadata.Author?.value || "");
            return {
                source: "Wikimedia Commons",
                title,
                artist,
                album: "",
                duration: 0,
                license: license || licenseLabel(licenseUrl, "Free license"),
                licenseKind: "cc",
                licenseUrl,
                download: { type: "url", url, headers: { "User-Agent": USER_AGENT } },
                ...rate(query, title, artist)
            };
        })
        .filter(Boolean);
}

// ccMixter's JSON field names are read defensively because the API is lightly documented.
function parseCcMixter(data, query) {
    const records = Array.isArray(data) ? data : Array.isArray(data?.records) ? data.records : [];
    return records
        .map(record => {
            const title = stripHtml(record.upload_name || record.name || "");
            const artist = stripHtml(record.user_real_name || record.user_name || record.artist || "");
            const files = Array.isArray(record.files) ? record.files : [];
            const audio = files
                .filter(file => AUDIO_EXT.test(String(file.download_url || file.file_name || "")))
                .sort((a, b) => (/\.mp3/i.test(b.download_url || "") ? 1 : 0) - (/\.mp3/i.test(a.download_url || "") ? 1 : 0))[0];
            if (!title || !audio?.download_url) return null;
            const licenseUrl = String(record.license_url || "");
            const license = String(record.license_name || "");
            if (!isFreeLicense(license, licenseUrl)) return null;
            return {
                source: "ccMixter",
                title,
                artist,
                album: "",
                duration: parseClock(audio.file_format_info?.ps || audio.file_format_info?.length),
                license: licenseLabel(licenseUrl, license || "Creative Commons"),
                licenseKind: "cc",
                licenseUrl,
                download: { type: "url", url: String(audio.download_url) },
                ...rate(query, title, artist)
            };
        })
        .filter(Boolean);
}

// Merge, drop duplicates, sort by relevance, and keep a mix of catalogs.
function rankResults(candidates, { max = MAX_RESULTS, perSource = MAX_PER_SOURCE, minScore = MIN_SCORE, minCoverage = MIN_COVERAGE } = {}) {
    const seen = new Set();
    const counts = new Map();
    const list = [];
    for (const candidate of candidates.slice().sort((a, b) => b.score - a.score)) {
        if (candidate.score < minScore) continue;
        if ((candidate.coverage ?? 1) < minCoverage) continue;
        const key = [normalize(candidate.title), normalize(candidate.artist), Math.round(candidate.duration / 5)].join("|");
        if (seen.has(key)) continue;
        if ((counts.get(candidate.source) || 0) >= perSource) continue;
        seen.add(key);
        counts.set(candidate.source, (counts.get(candidate.source) || 0) + 1);
        list.push(candidate);
        if (list.length >= max) break;
    }
    return list;
}

// ---------- catalog searches ----------

const http = (url, options = {}) =>
    axios.get(url, { timeout: SEARCH_TIMEOUT_MS, headers: { "User-Agent": USER_AGENT, ...(options.headers || {}) }, ...options });

function audiusHeaders() {
    return process.env.AUDIUS_API_KEY ? { "x-api-key": process.env.AUDIUS_API_KEY } : {};
}

async function searchAudius(query) {
    const { data } = await http(`${AUDIUS_API}/tracks/search`, {
        params: { query, limit: 20, only_downloadable: "true", app_name: APP_NAME },
        headers: audiusHeaders()
    });
    return parseAudius(data, query);
}

async function searchJamendo(query) {
    const clientId = process.env.JAMENDO_CLIENT_ID;
    if (!clientId) return null; // not configured
    const { data } = await http(JAMENDO_API, {
        params: { client_id: clientId, format: "json", search: query, audiodownload_allowed: true, audioformat: "mp32", limit: 20 }
    });
    return parseJamendo(data, query);
}

async function searchInternetArchive(query) {
    const terms = normalize(query).split(" ").filter(Boolean).slice(0, 8);
    if (!terms.length) return [];
    const { data } = await http(ARCHIVE_SEARCH, {
        params: {
            q: `mediatype:audio AND (${terms.map(term => `"${term}"`).join(" AND ")})`,
            fl: ["identifier", "title", "creator", "licenseurl", "rights"],
            rows: 30,
            page: 1,
            output: "json"
        }
    });
    return parseArchiveDocs(data, query);
}

async function searchCommons(query) {
    const headers = { "User-Agent": USER_AGENT };
    const { data } = await http(COMMONS_API, {
        params: { action: "query", list: "search", srsearch: `filetype:audio ${query}`, srnamespace: 6, srlimit: 25, format: "json" },
        headers
    });
    const titles = (data?.query?.search || []).map(page => page.title).filter(Boolean);
    if (!titles.length) return [];
    const { data: details } = await http(COMMONS_API, {
        params: { action: "query", titles: titles.join("|"), prop: "imageinfo", iiprop: "url|size|mime|extmetadata", format: "json" },
        headers
    });
    return parseCommons(data, details, query);
}

async function searchCcMixter(query) {
    const { data } = await http(CCMIXTER_API, {
        params: { f: "json", search: query, search_type: "all", limit: 15 }
    });
    return parseCcMixter(data, query);
}

const PROVIDERS = [
    { name: "Audius", search: searchAudius },
    { name: "Jamendo", search: searchJamendo },
    { name: "Internet Archive", search: searchInternetArchive },
    { name: "Wikimedia Commons", search: searchCommons },
    { name: "ccMixter", search: searchCcMixter }
];

function withTimeout(promise, ms) {
    let timer;
    return Promise.race([
        promise,
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("timeout")), ms); })
    ]).finally(() => clearTimeout(timer));
}

// Searches every catalog at the same time; one slow or broken catalog never blocks the others.
// status: [{ source, state: "ok" | "error" | "skipped", count }]
async function searchAll(query, providers = PROVIDERS) {
    const settled = await Promise.allSettled(
        providers.map(provider => withTimeout(Promise.resolve().then(() => provider.search(query)), SEARCH_TIMEOUT_MS + 3000))
    );
    const all = [];
    const status = settled.map((outcome, index) => {
        const source = providers[index].name;
        if (outcome.status === "rejected") {
            console.warn(`[MUSIC] ${source} failed:`, outcome.reason?.message || outcome.reason);
            return { source, state: "error", count: 0 };
        }
        if (outcome.value === null) return { source, state: "skipped", count: 0 };
        all.push(...outcome.value);
        return { source, state: "ok", count: outcome.value.length };
    });
    return { results: rankResults(all), status };
}

// ---------- download ----------

async function fetchAudio(url, headers = {}, params = undefined, depth = 0) {
    const response = await axios.get(url, {
        responseType: "arraybuffer",
        headers: { "User-Agent": USER_AGENT, ...headers },
        params,
        timeout: DOWNLOAD_TIMEOUT_MS,
        maxContentLength: MAX_AUDIO_BYTES,
        maxBodyLength: MAX_AUDIO_BYTES,
        maxRedirects: 5,
        validateStatus: status => status === 200
    });
    const audio = Buffer.from(response.data);
    const contentType = String(response.headers["content-type"] || "").toLowerCase();

    // Some catalogs answer with JSON that holds the real file address.
    if (contentType.includes("json") && depth === 0) {
        let address = "";
        try {
            const body = JSON.parse(audio.toString("utf8"));
            address = typeof body?.data === "string" ? body.data : typeof body?.url === "string" ? body.url : "";
        } catch {}
        if (/^https:\/\//i.test(address)) return fetchAudio(address, headers, undefined, 1);
        throw new Error("Source returned no file address");
    }

    if (audio.length < MIN_AUDIO_BYTES) throw new Error("Audio payload too small");
    const looksAudio =
        contentType.includes("audio") ||
        contentType.includes("ogg") ||
        contentType.includes("octet-stream") ||
        (audio[0] === 0xff && (audio[1] & 0xe0) === 0xe0) ||
        (audio[0] === 0x49 && audio[1] === 0x44 && audio[2] === 0x33) ||
        audio.slice(0, 4).toString() === "OggS" ||
        audio.slice(0, 4).toString() === "fLaC" ||
        audio.slice(0, 4).toString() === "RIFF";
    if (!looksAudio) throw new Error("Source returned non-audio content");
    return { audio, contentType };
}

// Downloads the file behind a search result. Returns { audio, contentType, name }.
async function download(candidate) {
    const spec = candidate.download || {};

    if (spec.type === "audius") {
        const endpoint = `${AUDIUS_API}/tracks/${encodeURIComponent(spec.id)}/download`;
        try {
            return { ...(await fetchAudio(endpoint, audiusHeaders(), { app_name: APP_NAME })), name: "" };
        } catch (error) {
            // Audius may answer with JSON that holds the file address instead of the file itself.
            const status = error.response?.status;
            const body = Buffer.isBuffer(error.response?.data) ? error.response.data.toString("utf8", 0, 300) : "";
            console.warn("[MUSIC] Audius download refused:", status || error.message, body.replace(/\s+/g, " "));
            throw error;
        }
    }

    if (spec.type === "archive") {
        const { data } = await http(`${ARCHIVE_META}${encodeURIComponent(spec.identifier)}`);
        const file = pickArchiveFile(data?.files, spec.query || candidate.title);
        if (!file) throw new Error("No supported audio file within the size limit");
        const url = ARCHIVE_DOWNLOAD + encodeURIComponent(spec.identifier) + "/" +
            String(file.name).split("/").map(encodeURIComponent).join("/");
        return { ...(await fetchAudio(url)), name: file.name };
    }

    return { ...(await fetchAudio(spec.url, spec.headers || {})), name: spec.url };
}

module.exports = {
    searchAll,
    download,
    rankResults,
    parseAudius,
    parseJamendo,
    parseArchiveDocs,
    parseCommons,
    parseCcMixter,
    pickArchiveFile,
    scoreTrack,
    queryCoverage,
    formatDuration,
    licenseLabel,
    getMimeAndExtension,
    safeFilename,
    PROVIDERS,
    MAX_RESULTS,
    MAX_PER_SOURCE
};
