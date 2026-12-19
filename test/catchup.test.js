const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { createStore, MAX_MESSAGES, KEEP_MS } = require("../lib/catchup");
const { parseSummary, buildTranscript, basicOverview } = require("../lib/catchup-ai");
const { parseJsonObject } = require("../lib/jsonReply");

const G = "120363000000000001@g.us";

function tempStore() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nexora-catchup-"));
    const file = path.join(dir, "catchup.json");
    return { dir, file, store: createStore(file, { saveDelayMs: 10 }) };
}

test("messages are stored, deduplicated and filtered by time", () => {
    const { dir, store } = tempStore();
    try {
        const now = Date.now();
        assert.equal(store.add(G, { id: "a", at: now - 5000, text: "one", name: "Ann" }), true);
        assert.equal(store.add(G, { id: "a", at: now - 5000, text: "one" }), false);
        store.add(G, { id: "b", at: now - 60 * 60 * 1000, text: "older", name: "Bob" });
        const all = store.messages(G);
        assert.deepEqual(all.map(m => m.id), ["b", "a"]); // kept sorted
        assert.equal(store.messages(G, { since: now - 1000 }).length, 0);
        assert.equal(store.messages(G, { since: now - 10000 }).length, 1);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test("old messages are pruned and the buffer is capped", () => {
    const { dir, store } = tempStore();
    try {
        const now = Date.now();
        store.add(G, { id: "old", at: now - KEEP_MS - 1000, text: "too old" });
        store.add(G, { id: "new", at: now, text: "fresh" });
        assert.deepEqual(store.messages(G).map(m => m.id), ["new"]);

        for (let i = 0; i < MAX_MESSAGES + 20; i++) store.add(G, { id: "m" + i, at: now + i, text: "x" });
        assert.equal(store.messages(G).length, MAX_MESSAGES);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test("text is shortened and flattened, clear removes a group", () => {
    const { dir, store } = tempStore();
    try {
        store.add(G, { id: "1", text: "a\n\n   b " + "z".repeat(1000) });
        const [message] = store.messages(G);
        assert.ok(message.text.length <= 300);
        assert.ok(!message.text.includes("\n"));
        assert.equal(store.clear(G), 1);
        assert.equal(store.list().length, 0);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test("flush writes a private file that a new store can read, and corrupt files are kept", () => {
    const { dir, file, store } = tempStore();
    try {
        store.track(G, "Family");
        store.add(G, { id: "1", text: "hello", name: "Ann", forMe: true });
        store.flush();
        if (process.platform !== "win32") assert.equal(fs.statSync(file).mode & 0o777, 0o600);

        const again = createStore(file);
        assert.equal(again.name(G), "Family");
        assert.equal(again.messages(G)[0].forMe, true);
        assert.equal(again.list()[0].count, 1);

        fs.writeFileSync(file, "{not json");
        const broken = createStore(file);
        assert.equal(broken.list().length, 0);
        assert.ok(fs.readdirSync(dir).some(name => name.includes(".corrupt-")));
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test("parseJsonObject accepts fences and surrounding prose, rejects non-objects", () => {
    const fence = "\u0060\u0060\u0060";
    assert.deepEqual(parseJsonObject(`${fence}json\n{"a":1}\n${fence}`), { a: 1 });
    assert.deepEqual(parseJsonObject('Sure! {"a":1} done'), { a: 1 });
    assert.equal(parseJsonObject("[1,2]"), null);
    assert.equal(parseJsonObject("nothing"), null);
    assert.equal(parseJsonObject(""), null);
});

test("parseSummary cleans and limits the AI answer", () => {
    const result = parseSummary(JSON.stringify({
        summary: "  They plan\nthe trip. ",
        topics: ["a", "b", "c", "d", "e", "f", "g", 5],
        decisions: "no",
        open: ["Who drives?"]
    }));
    assert.equal(result.summary, "They plan the trip.");
    assert.equal(result.topics.length, 6);
    assert.deepEqual(result.decisions, []);
    assert.deepEqual(result.open, ["Who drives?"]);
    assert.equal(parseSummary("{}"), null);
    assert.equal(parseSummary("garbage"), null);
});

test("transcript keeps the newest messages within budget and cannot fake the owner", () => {
    const now = Date.now();
    const messages = Array.from({ length: 50 }, (_, i) => ({
        at: now + i * 1000, from: "237611111111", name: i === 49 ? "me" : "Ann", text: "message " + i + " " + "x".repeat(40), me: false
    }));
    messages.push({ at: now + 99000, from: "", name: "", text: "my own", me: true });

    const { text, omitted } = buildTranscript(messages, { timeZone: "Africa/Douala", maxChars: 600 });
    assert.ok(omitted > 0);
    assert.ok(text.length <= 700);
    assert.ok(text.includes("ME: my own"));
    assert.ok(text.includes("me (member):"));
    assert.ok(!text.includes("message 0 "));
});

test("basicOverview ranks the most active people and ignores the owner", () => {
    const overview = basicOverview([
        { from: "1", name: "Ann", me: false }, { from: "1", name: "Ann", me: false },
        { from: "2", name: "Bob", me: false }, { from: "", name: "", me: true }
    ]);
    assert.equal(overview.total, 4);
    assert.equal(overview.people, 2);
    assert.deepEqual(overview.top.map(p => [p.name, p.count]), [["Ann", 2], ["Bob", 1]]);
});
