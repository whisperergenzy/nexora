const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { createStore, formatWait, parseDuration, MAX_CHATS, MAX_PENDING_PER_CHAT } = require("../lib/unreplied");

function tempFile() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nexora-unreplied-"));
    return { dir, file: path.join(dir, "unreplied.json") };
}

const MIN = 60 * 1000;
const HOUR = 60 * MIN;

test("a chat is listed after an incoming message and cleared by the owner's reply", () => {
    const { dir, file } = tempFile();
    try {
        const store = createStore(file);
        const now = Date.now();
        store.recordIncoming(["237611111111"], { at: now - 3 * HOUR, text: "Hello?", name: "Amina", number: "237611111111" });
        store.recordIncoming(["237611111111"], { at: now - 2 * HOUR, text: "Are you there?" });

        const waiting = store.list({ now });
        assert.equal(waiting.length, 1);
        assert.equal(waiting[0].name, "Amina");
        assert.equal(waiting[0].number, "237611111111");
        assert.equal(waiting[0].count, 2);
        assert.equal(waiting[0].since, now - 3 * HOUR);
        assert.deepEqual(waiting[0].messages, ["Hello?", "Are you there?"]);

        store.recordReply(["237611111111"], { at: now - HOUR });
        assert.equal(store.list({ now }).length, 0);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test("a reply only answers the messages that came before it", () => {
    const { dir, file } = tempFile();
    try {
        const store = createStore(file);
        const now = Date.now();
        store.recordIncoming(["a"], { at: now - 3 * HOUR, text: "first" });
        store.recordReply(["a"], { at: now - 2 * HOUR });
        store.recordIncoming(["a"], { at: now - HOUR, text: "second" });
        assert.deepEqual(store.list({ now })[0].messages, ["second"]);

        // A message delivered late (older than the owner's reply) is already answered.
        assert.equal(store.recordIncoming(["a"], { at: now - 150 * MIN, text: "late" }), false);
        assert.deepEqual(store.list({ now })[0].messages, ["second"]);

        // Same-second tie: a message that arrives after the reply is new.
        store.recordReply(["a"], { at: now });
        assert.equal(store.list({ now }).length, 0);
        assert.equal(store.recordIncoming(["a"], { at: now, text: "same second" }), true);
        assert.deepEqual(store.list({ now })[0].messages, ["same second"]);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test("phone number and LID are the same chat", () => {
    const { dir, file } = tempFile();
    try {
        const store = createStore(file);
        const now = Date.now();
        store.recordIncoming(["555000", "237622222222"], { at: now - HOUR, text: "hi", number: "237622222222" });
        store.recordIncoming(["555000"], { at: now - 30 * MIN, text: "again" });
        assert.equal(store.list({ now }).length, 1);
        // The owner answers through the phone-number form.
        store.recordReply(["237622222222"], { at: now });
        assert.equal(store.list({ now }).length, 0);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test("list sorts by longest wait and can hide recent chats", () => {
    const { dir, file } = tempFile();
    try {
        const store = createStore(file);
        const now = Date.now();
        store.recordIncoming(["new"], { at: now - 10 * MIN, text: "recent" });
        store.recordIncoming(["old"], { at: now - 5 * HOUR, text: "old" });
        store.recordIncoming(["mid"], { at: now - 2 * HOUR, text: "mid" });

        assert.deepEqual(store.list({ now }).map(item => item.key), ["old", "mid", "new"]);
        assert.deepEqual(store.list({ now, minAgeMs: HOUR }).map(item => item.key), ["old", "mid"]);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test("dismiss and clear remove chats without a reply", () => {
    const { dir, file } = tempFile();
    try {
        const store = createStore(file);
        const now = Date.now();
        store.recordIncoming(["a"], { at: now - HOUR, text: "a" });
        store.recordIncoming(["b"], { at: now - HOUR, text: "b" });
        store.recordIncoming(["c"], { at: now - HOUR, text: "c" });

        assert.equal(store.dismiss("a"), true);
        assert.equal(store.dismiss("a"), false);
        assert.equal(store.dismiss("missing"), false);
        assert.equal(store.list({ now }).length, 2);
        assert.equal(store.clear(), 2);
        assert.equal(store.list({ now }).length, 0);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test("only a few short snippets are kept per chat", () => {
    const { dir, file } = tempFile();
    try {
        const store = createStore(file);
        const now = Date.now();
        for (let i = 0; i < MAX_PENDING_PER_CHAT + 4; i++) {
            store.recordIncoming(["a"], { at: now - (100 - i) * MIN, text: "m" + i + " " + "x".repeat(1000) });
        }
        const [chat] = store.list({ now });
        assert.equal(chat.count, MAX_PENDING_PER_CHAT);
        assert.ok(chat.messages.every(text => text.length <= 300));
        assert.ok(chat.messages[chat.messages.length - 1].startsWith("m" + (MAX_PENDING_PER_CHAT + 3)));
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test("the number of tracked chats is capped", () => {
    const { dir, file } = tempFile();
    try {
        const store = createStore(file);
        const now = Date.now();
        for (let i = 0; i < MAX_CHATS + 20; i++) {
            store.recordIncoming(["chat" + i], { at: now - (MAX_CHATS + 20 - i) * MIN, text: "hi" });
        }
        const waiting = store.list({ now });
        assert.equal(waiting.length, MAX_CHATS);
        // The quietest chats are the ones dropped.
        assert.ok(!waiting.some(item => item.key === "chat0"));
        assert.ok(waiting.some(item => item.key === "chat" + (MAX_CHATS + 19)));
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test("data survives a restart and a damaged file is preserved, not lost", () => {
    const { dir, file } = tempFile();
    try {
        const now = Date.now();
        createStore(file).recordIncoming(["a"], { at: now - HOUR, text: "persisted", name: "Amina" });
        assert.equal(createStore(file).list({ now })[0].messages[0], "persisted");

        fs.writeFileSync(file, "{ not json");
        const store = createStore(file);
        assert.deepEqual(store.list({ now }), []);
        assert.ok(fs.readdirSync(dir).some(name => name.includes(".corrupt-")));
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test("formatWait and parseDuration", () => {
    assert.equal(formatWait(20 * 1000), "1m");
    assert.equal(formatWait(45 * MIN), "45m");
    assert.equal(formatWait(2 * HOUR), "2h");
    assert.equal(formatWait(3 * HOUR + 20 * MIN), "3h 20m");
    assert.equal(formatWait(26 * HOUR), "1d 2h");
    assert.equal(formatWait(48 * HOUR), "2d");

    assert.equal(parseDuration("30m"), 30 * MIN);
    assert.equal(parseDuration("2h"), 2 * HOUR);
    assert.equal(parseDuration("1D"), 24 * HOUR);
    assert.equal(parseDuration("2 h"), 2 * HOUR);
    for (const bad of ["", "h", "0h", "2x", "-2h", "two hours", "1000h", undefined]) {
        assert.equal(parseDuration(bad), null, String(bad));
    }
});
