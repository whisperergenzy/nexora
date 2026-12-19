const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { createStore, findViewOnce, KEEP_MS, MAX_FILES } = require("../lib/viewonce");

function tempStore() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nexora-vo-"));
    return { dir, store: createStore(path.join(dir, "vo")) };
}

test("findViewOnce detects wrapped and flagged view-once photos and videos only", () => {
    const image = { imageMessage: { caption: "hi" } };
    assert.equal(findViewOnce({ viewOnceMessageV2: { message: image } }).type, "image");
    assert.equal(findViewOnce({ viewOnceMessage: { message: { videoMessage: {} } } }).type, "video");
    assert.equal(findViewOnce({ ephemeralMessage: { message: { viewOnceMessageV2Extension: { message: image } } } }).type, "image");
    assert.equal(findViewOnce({ imageMessage: { viewOnce: true } }).type, "image");
    assert.equal(findViewOnce(image), null); // ordinary photo
    assert.equal(findViewOnce({ conversation: "x" }), null);
    assert.equal(findViewOnce(null), null);
});

test("saved media can be read back with its caption and type", () => {
    const { dir, store } = tempStore();
    try {
        assert.equal(store.save("ABC123", { buffer: Buffer.from("data"), type: "image", caption: "hello" }), true);
        const saved = store.get("ABC123");
        assert.equal(saved.type, "image");
        assert.equal(saved.caption, "hello");
        assert.equal(saved.buffer.toString(), "data");
        assert.equal(store.count(), 1);
        assert.equal(store.get("missing"), null);
        if (process.platform !== "win32") {
            assert.equal(fs.statSync(path.join(dir, "vo", "ABC123.bin")).mode & 0o777, 0o600);
        }
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test("ids cannot escape the folder and empty data is refused", () => {
    const { dir, store } = tempStore();
    try {
        assert.equal(store.save("../../evil", { buffer: Buffer.from("x"), type: "image" }), true);
        assert.deepEqual(fs.readdirSync(path.join(dir, "vo")).sort(), ["evil.bin", "evil.json"]);
        assert.equal(store.save("!!!", { buffer: Buffer.from("x"), type: "image" }), false);
        assert.equal(store.save("empty", { buffer: Buffer.alloc(0), type: "image" }), false);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test("old files expire, the folder is capped, and clear removes everything", () => {
    const { dir, store } = tempStore();
    try {
        store.save("old", { buffer: Buffer.from("x"), type: "image" });
        const metaFile = path.join(dir, "vo", "old.json");
        const meta = JSON.parse(fs.readFileSync(metaFile, "utf8"));
        meta.at = Date.now() - KEEP_MS - 1000;
        fs.writeFileSync(metaFile, JSON.stringify(meta));
        assert.equal(store.get("old"), null);
        assert.equal(store.count(), 0);

        for (let i = 0; i < MAX_FILES + 5; i++) store.save("m" + i, { buffer: Buffer.from("x"), type: "video" });
        assert.equal(store.count(), MAX_FILES);
        assert.equal(store.clear(), MAX_FILES);
        assert.equal(store.count(), 0);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});
