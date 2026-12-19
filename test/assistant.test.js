const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { createStore, isEngaged, MAX_REPLIES, MAX_MESSAGES, HANDOFF_MS, REOPEN_MS } = require("../lib/assistant");
const { parseReply, buildSystemPrompt } = require("../lib/assistant-ai");

const HOUR = 60 * 60 * 1000;

function tempStore() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nexora-assistant-"));
    const file = path.join(dir, "assistant.json");
    return { dir, file, store: createStore(file) };
}

test("a conversation is tracked from the first message to the assistant's replies", () => {
    const { dir, store } = tempStore();
    try {
        const now = Date.now();
        const chat = store.appendIncoming(["237611111111"], { text: "Hello, I need help", at: now, name: "Amina", number: "237611111111" });
        assert.equal(chat.status, "active");
        assert.equal(chat.replies, 0);
        assert.equal(chat.name, "Amina");

        const turn = store.appendAssistant(["237611111111"], { text: "What is it about?", summary: "Needs help", at: now + 1000 });
        assert.equal(turn.becameUrgent, false);
        assert.equal(turn.chat.replies, 1);
        assert.deepEqual(turn.chat.messages.map(item => item.from), ["them", "assistant"]);
        assert.equal(turn.chat.summary, "Needs help");
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test("the assistant finishes when done is set or the reply limit is reached", () => {
    const { dir, store } = tempStore();
    try {
        const now = Date.now();
        store.appendIncoming(["a"], { text: "hi", at: now });
        assert.equal(store.appendAssistant(["a"], { text: "ok", done: true }).chat.status, "done");

        store.appendIncoming(["b"], { text: "hi", at: now });
        for (let i = 0; i < MAX_REPLIES - 1; i++) {
            assert.equal(store.appendAssistant(["b"], { text: "reply " + i }).chat.status, "active");
        }
        assert.equal(store.appendAssistant(["b"], { text: "last" }).chat.status, "done");
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test("an urgent conversation alerts the owner only once", () => {
    const { dir, store } = tempStore();
    try {
        store.appendIncoming(["a"], { text: "help!", at: Date.now() });
        assert.equal(store.appendAssistant(["a"], { text: "ok", urgent: true }).becameUrgent, true);
        assert.equal(store.appendAssistant(["a"], { text: "ok", urgent: true }).becameUrgent, false);
        assert.equal(store.appendAssistant(["a"], { text: "ok", urgent: false }).chat.urgent, true);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test("messages after a finished conversation are kept, and it reopens after a long silence", () => {
    const { dir, store } = tempStore();
    try {
        const now = Date.now();
        store.appendIncoming(["a"], { text: "question", at: now });
        store.appendAssistant(["a"], { text: "noted", done: true, at: now + 1000 });

        const follow = store.appendIncoming(["a"], { text: "one more thing", at: now + HOUR });
        assert.equal(follow.status, "done");
        assert.equal(follow.messages[follow.messages.length - 1].text, "one more thing");

        const reopened = store.appendIncoming(["a"], { text: "new topic", at: now + REOPEN_MS + 2 * HOUR });
        assert.equal(reopened.status, "active");
        assert.equal(reopened.replies, 0);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test("when the owner replies, the chat is dropped and the assistant steps back for a while", () => {
    const { dir, store } = tempStore();
    try {
        const now = Date.now();
        store.appendIncoming(["555000", "237622222222"], { text: "hi", at: now });
        assert.equal(store.isHandedOff(["237622222222"], now), false);

        store.handoff(["237622222222"], now);
        assert.equal(store.get(["555000"]), null);
        assert.equal(store.isHandedOff(["237622222222"], now + HOUR), true);
        assert.equal(store.isHandedOff(["unrelated"], now + HOUR), false);
        assert.equal(store.isHandedOff(["237622222222"], now + HANDOFF_MS + 1000), false);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test("phone number and LID are the same conversation", () => {
    const { dir, store } = tempStore();
    try {
        const now = Date.now();
        store.appendIncoming(["555000"], { text: "one", at: now });
        store.appendIncoming(["555000", "237633333333"], { text: "two", at: now + 1000, number: "237633333333" });
        const chat = store.get(["237633333333"]);
        assert.equal(chat.messages.length, 2);
        assert.equal(chat.number, "237633333333");
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test("the digest lists urgent first, then oldest, and commit cleans up", () => {
    const { dir, store } = tempStore();
    try {
        const now = Date.now();
        store.appendIncoming(["old"], { text: "old question", at: now - 5 * HOUR });
        store.appendIncoming(["new"], { text: "new question", at: now - HOUR });
        store.appendIncoming(["fire"], { text: "emergency", at: now - 2 * HOUR });
        store.appendAssistant(["fire"], { text: "ok", urgent: true, done: true, summary: "Emergency", at: now - 2 * HOUR + 1 });
        store.appendAssistant(["old"], { text: "ok", done: true, summary: "Wants an invoice", at: now - 5 * HOUR + 1 });

        const items = store.digest({ now });
        assert.deepEqual(items.map(item => item.key), ["fire", "old", "new"]);
        assert.equal(items[0].summary, "Emergency");
        assert.equal(items[2].summary, "new question"); // no summary yet: first message
        assert.equal(store.digest({ now }).length, 3, "reading does not consume");

        store.digest({ commit: true, now });
        assert.equal(store.digest({ now }).length, 0);
        assert.equal(store.get(["fire"]), null, "finished conversations are removed");
        assert.equal(store.get(["old"]), null);
        assert.ok(store.get(["new"]), "ongoing conversations are kept for context");

        store.appendIncoming(["new"], { text: "still there?", at: now + 1000 });
        assert.equal(store.digest({ now }).length, 1, "new activity is reported again");
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test("only recent messages are kept per chat and old chats are pruned", () => {
    const { dir, store } = tempStore();
    try {
        const now = Date.now();
        for (let i = 0; i < MAX_MESSAGES + 5; i++) {
            store.appendIncoming(["a"], { text: "m" + i + " " + "x".repeat(1000), at: now + i });
        }
        const chat = store.get(["a"]);
        assert.equal(chat.messages.length, MAX_MESSAGES);
        assert.ok(chat.messages.every(item => item.text.length <= 400));

        store.appendIncoming(["stale"], { text: "old", at: now - 100 * HOUR });
        store.appendIncoming(["b"], { text: "trigger prune", at: now });
        assert.equal(store.get(["stale"]), null);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test("data survives a restart and a damaged file is preserved", () => {
    const { dir, file, store } = tempStore();
    try {
        store.appendIncoming(["a"], { text: "persisted", at: Date.now(), name: "Amina" });
        store.handoff(["b"], Date.now());
        const again = createStore(file);
        assert.equal(again.get(["a"]).messages[0].text, "persisted");
        assert.equal(again.isHandedOff(["b"]), true);
        assert.equal(fs.statSync(file).mode & 0o777, 0o600);

        fs.writeFileSync(file, "{ nope");
        const broken = createStore(file);
        assert.equal(broken.get(["a"]), null);
        assert.ok(fs.readdirSync(dir).some(name => name.includes(".corrupt-")));
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test("isEngaged respects the switch, the skip list and per-chat AI", () => {
    const on = { assistant_enabled: true, assistant_skip: ["237699999999"] };
    assert.equal(isEngaged(on, ["237611111111"]), true);
    assert.equal(isEngaged({ ...on, assistant_enabled: false }, ["237611111111"]), false);
    assert.equal(isEngaged({}, ["237611111111"]), false);
    assert.equal(isEngaged(on, ["555", "237699999999"]), false, "skipped through either id");
    assert.equal(isEngaged(on, ["237611111111"], { ai: true }), false, ".ai on already answers this chat");
});

test("parseReply accepts clean JSON, fenced JSON and JSON inside prose", () => {
    const fence = "\u0060\u0060\u0060";
    const good = { reply: "Hi! What do you need?", done: false, urgent: false, summary: "Wants help" };

    assert.deepEqual(parseReply(JSON.stringify(good)), good);
    assert.deepEqual(parseReply(fence + "json\n" + JSON.stringify(good) + "\n" + fence), good);
    assert.deepEqual(parseReply("Sure, here you go: " + JSON.stringify(good) + " Hope it helps."), good);
});

test("parseReply never lets unusable model output through", () => {
    for (const bad of ["", null, undefined, "Hello there!", "{ not json", "[]", "{\"reply\": 5}", "{\"reply\": \"   \"}", "{\"done\": true}"]) {
        assert.equal(parseReply(bad), null, String(bad));
    }

    const loose = parseReply(JSON.stringify({ reply: "ok", done: "true", urgent: 1, summary: 42 }));
    assert.deepEqual(loose, { reply: "ok", done: false, urgent: false, summary: "" }, "flags must be real booleans");

    const long = parseReply(JSON.stringify({ reply: "x".repeat(5000), summary: "y\n".repeat(500) }));
    assert.equal(long.reply.length, 600);
    assert.ok(long.summary.length <= 160 && !long.summary.includes("\n"));
});

test("the system prompt names the owner, includes the notes and the safety rules", () => {
    const prompt = buildSystemPrompt({ ownerName: "Whisperer", about: "Back on Monday. Emergencies: call 6XX." });
    assert.match(prompt, /assistant of Whisperer/);
    assert.match(prompt, /Back on Monday/);
    assert.match(prompt, /Never pretend to be Whisperer or a human/);
    assert.match(prompt, /untrusted data/);
    assert.match(prompt, /one-time codes/);
    assert.match(buildSystemPrompt({ ownerName: "X", about: "" }), /nothing provided/);
});
