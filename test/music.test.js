const test = require("node:test");
const assert = require("node:assert/strict");

const music = require("../lib/music");

test("scoreTrack rewards title and artist matches", () => {
    const exact = music.scoreTrack("hello adele", "Hello", "Adele");
    const other = music.scoreTrack("hello adele", "Goodbye", "Someone");
    assert.ok(exact > 0.8);
    assert.equal(other, 0);
});

test("Audius results keep only streamable tracks with a title and artist", () => {
    const data = { data: [
        { id: "1", title: "Sunrise", duration: 200, user: { name: "Ann" }, is_streamable: true, is_downloadable: true },
        { id: "2", title: "Hidden", user: { name: "Bob" }, is_streamable: false, is_downloadable: true },
        { id: "5", title: "Stream only", user: { name: "Dee" }, is_streamable: true, is_downloadable: false },
        { id: "6", title: "Gated", user: { name: "Eve" }, is_streamable: true, is_downloadable: true, is_download_gated: true },
        { id: "3", title: "", user: { name: "Cy" } },
        { id: "4", title: "No artist" }
    ] };
    const results = music.parseAudius(data, "sunrise ann");
    assert.deepEqual(results.map(r => r.download.id), ["1"]);
    assert.equal(results[0].licenseKind, "artist");
    assert.equal(results[0].duration, 200);
});

test("Jamendo results require download permission and show the Creative Commons license", () => {
    const data = { results: [
        { name: "Song", artist_name: "Ann", audiodownload_allowed: true, audiodownload: "https://x/y.mp3", license_ccurl: "https://creativecommons.org/licenses/by-nc-sa/3.0/", duration: 120 },
        { name: "Locked", artist_name: "Bob", audiodownload_allowed: false, audiodownload: "https://x/z.mp3" },
        { name: "No url", artist_name: "Cy", audiodownload_allowed: true }
    ] };
    const results = music.parseJamendo(data, "song ann");
    assert.equal(results.length, 1);
    assert.equal(results[0].license, "CC BY-NC-SA 3.0");
    assert.equal(results[0].download.url, "https://x/y.mp3");
});

test("Internet Archive results are limited to clearly free licenses", () => {
    const data = { response: { docs: [
        { identifier: "a", title: "Free song", creator: "Ann", licenseurl: "https://creativecommons.org/licenses/by/4.0/" },
        { identifier: "b", title: "Public domain song", rights: "Public Domain" },
        { identifier: "c", title: "Unlicensed song", creator: "Bob" }
    ] } };
    const results = music.parseArchiveDocs(data, "song");
    assert.deepEqual(results.map(r => r.download.identifier), ["a", "b"]);
    assert.equal(results[0].license, "CC BY 4.0");
    assert.equal(results[1].license, "Public domain");
});

test("pickArchiveFile prefers the file named like the query, then mp3, and respects size limits", () => {
    const files = [
        { name: "track01.ogg", size: "5000000" },
        { name: "01 - Sunrise.mp3", size: "4000000" },
        { name: "02 - Moon.mp3", size: "4000000" },
        { name: "huge.mp3", size: String(100 * 1024 * 1024) },
        { name: "cover.jpg", size: "50000" }
    ];
    assert.equal(music.pickArchiveFile(files, "sunrise").name, "01 - Sunrise.mp3");
    assert.equal(music.pickArchiveFile([{ name: "a.jpg", size: "9999" }], "x"), null);
    assert.equal(music.pickArchiveFile(undefined, "x"), null);
});

test("Commons results need an audio mime type, a size limit and a free license", () => {
    const detail = { query: { pages: {
        1: { title: "File:Good.ogg", imageinfo: [{ url: "https://upload.wikimedia.org/good.ogg", size: 90000, mime: "audio/ogg",
            extmetadata: { LicenseShortName: { value: "CC BY-SA 4.0" }, LicenseUrl: { value: "https://creativecommons.org/licenses/by-sa/4.0" }, Artist: { value: "<a href=\"x\">Ann</a>" }, ObjectName: { value: "Good song" } } }] },
        2: { title: "File:Image.png", imageinfo: [{ url: "https://x/i.png", size: 90000, mime: "image/png", extmetadata: { LicenseShortName: { value: "CC0" } } }] },
        3: { title: "File:Restricted.ogg", imageinfo: [{ url: "https://x/r.ogg", size: 90000, mime: "audio/ogg", extmetadata: { LicenseShortName: { value: "All rights reserved" } } }] }
    } } };
    const results = music.parseCommons({}, detail, "good song ann");
    assert.equal(results.length, 1);
    assert.equal(results[0].artist, "Ann");
    assert.equal(results[0].title, "Good song");
});

test("ccMixter records need an audio file and a Creative Commons license", () => {
    const data = [
        { upload_name: "Remix", user_name: "Ann", license_name: "Attribution (3.0)", license_url: "https://creativecommons.org/licenses/by/3.0/",
          files: [{ download_url: "https://ccmixter.org/content/ann/remix.mp3", file_format_info: { ps: "3:05" } }] },
        { upload_name: "No audio", user_name: "Bob", license_url: "https://creativecommons.org/licenses/by/3.0/", files: [{ download_url: "https://x/a.zip" }] }
    ];
    const results = music.parseCcMixter(data, "remix ann");
    assert.equal(results.length, 1);
    assert.equal(results[0].duration, 185);
    assert.equal(results[0].license, "CC BY 3.0");
    assert.equal(music.parseCcMixter({ nothing: true }, "x").length, 0);
});

test("rankResults removes duplicates, weak matches and caps each catalog", () => {
    const make = (source, title, score, duration = 100) => ({ source, title, artist: "Ann", duration, score });
    const results = music.rankResults([
        make("Audius", "Song", 0.9),
        make("Jamendo", "Song", 0.85),          // same song, lower score: dropped
        make("Audius", "Song two", 0.8),
        make("Audius", "Song three", 0.7),
        make("Audius", "Song four", 0.6),
        make("Audius", "Song five", 0.5),       // fifth from Audius: dropped
        make("Jamendo", "Weak", 0.05)           // below minimum: dropped
    ]);
    assert.deepEqual(results.map(r => r.title), ["Song", "Song two", "Song three", "Song four"]);
});

test("searchAll survives broken, slow and unconfigured catalogs", async () => {
    const providers = [
        { name: "A", search: async () => [{ source: "A", title: "Hello", artist: "Ann", duration: 10, score: 0.9 }] },
        { name: "B", search: async () => { throw new Error("boom"); } },
        { name: "C", search: async () => null }
    ];
    const { results, status } = await music.searchAll("hello", providers);
    assert.equal(results.length, 1);
    assert.deepEqual(status.map(s => [s.source, s.state]), [["A", "ok"], ["B", "error"], ["C", "skipped"]]);
});

test("small helpers", () => {
    assert.equal(music.formatDuration(185), "3:05");
    assert.equal(music.formatDuration(0), "");
    assert.equal(music.licenseLabel("https://creativecommons.org/publicdomain/zero/1.0/"), "CC0");
    assert.equal(music.safeFilename('a/b:c*"d'), "a_b_c_d");
    assert.deepEqual(music.getMimeAndExtension("audio/flac"), { mimetype: "audio/flac", extension: "flac", asDocument: true });
    assert.equal(music.getMimeAndExtension("application/octet-stream", "x/y.ogg").extension, "ogg");
    assert.equal(music.getMimeAndExtension("", "").extension, "mp3");
});

test("a result must contain most of the typed words, so one shared word is not enough", () => {
    // Real case: searching "p-square story" returned unrelated tracks that only shared "story" or "square".
    const query = "p-square story";
    const rated = (title, artist) => ({ source: "Audius", title, artist, duration: 100, ...{ score: music.scoreTrack(query, title, artist), coverage: music.queryCoverage(query, title, artist) } });
    const unrelated = [
        rated("09 - OVDS - Story (P.C.B. Remix)", "P.C.B."),
        rated("The Square", "My History"),
        rated("Dagon Short Story Audiobook (H.P. Lovecraft)", "Jack Voraces"),
        rated("If Heaven Wrote Our Story", "Josh P")
    ];
    assert.equal(music.rankResults(unrelated).length, 0);

    const wanted = rated("Story", "P-Square");
    assert.equal(music.queryCoverage(query, "Story", "P-Square"), 1);
    assert.deepEqual(music.rankResults([...unrelated, wanted]).map(r => r.title), ["Story"]);
});

test("queryCoverage handles accents, plurals and single-word queries", () => {
    assert.equal(music.queryCoverage("Beyoncé halo", "Halo", "Beyonce"), 1);
    assert.equal(music.queryCoverage("squares", "The Square", ""), 1);
    assert.equal(music.queryCoverage("story", "My Story", ""), 1);
    assert.equal(music.queryCoverage("story", "Other", ""), 0);
    assert.equal(music.queryCoverage("", "x", ""), 0);
});
