const test = require("node:test");
const assert = require("node:assert/strict");
const guard = require("../lib/outgoing-message-guard");

test("recognizes only tracked outgoing messages as bot echoes", () => {
    const key = { id: "world-chain-echo-test", fromMe: true };
    guard.remember(key);
    assert.equal(guard.isBotSent(key), true);
    assert.equal(guard.isBotSent({ ...key, fromMe: false }), false);
    assert.equal(guard.isBotSent({ id: "untracked-message", fromMe: true }), false);
});
