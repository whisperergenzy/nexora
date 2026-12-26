const test = require("node:test");
const assert = require("node:assert/strict");
const { install } = require("../lib/redact-session");

test("session objects printed by libsignal are redacted", () => {
    const SessionRecord = require("libsignal/src/session_record");
    const printed = [];
    const original = { ...console };
    for (const method of ["log", "info", "warn", "error", "debug"]) {
        console[method] = (...args) => printed.push(args);
    }

    try {
        install();
        const session = SessionRecord.createEntry();
        session.currentRatchet = { rootKey: Buffer.from("secret") };
        session.indexInfo = { closed: -1 };
        new SessionRecord().closeSession(session);   // console.info
        new SessionRecord().closeSession(session);   // console.warn: already closed
        console.log("normal message");
    } finally {
        Object.assign(console, original);
    }

    assert.deepEqual(printed, [
        ["Closing session:", "[REDACTED: session keys]"],
        ["Session already closed", "[REDACTED: session keys]"],
        ["normal message"]
    ]);
});
