const test = require("node:test");
const assert = require("node:assert/strict");
const slowmode = require("../lib/slowmode");

test("slowmode parses whole durations up to one hour", () => {
    assert.equal(slowmode.parse("10"), 10);
    assert.equal(slowmode.parse("30s"), 30);
    assert.equal(slowmode.parse("5m"), 300);
    assert.equal(slowmode.parse("1h"), 3600);
    for (const bad of ["0", "1.5", "-2", "2h", "3601", "999999999", "abc", ""]) {
        assert.equal(slowmode.parse(bad), null, bad);
    }
});

test("slowmode notifies once per waiting period and can be cleared", () => {
    assert.equal(slowmode.check("g@g.us", "a", 10, 1000).allowed, true);
    assert.equal(slowmode.check("g@g.us", "a", 10, 2000).notify, true);
    assert.equal(slowmode.check("g@g.us", "a", 10, 3000).notify, false);
    assert.equal(slowmode.check("g@g.us", "a", 10, 11000).allowed, true);
    assert.equal(slowmode.check("g@g.us", "a", 10, 12000).notify, true);
    slowmode.clear("g@g.us");
    assert.equal(slowmode.check("g@g.us", "a", 10, 12500).allowed, true);
});

test("slowmode detects whether the bot is a group admin", () => {
    const sock = { user: { id: "111:4@s.whatsapp.net", lid: "999:4@lid" } };
    assert.equal(slowmode.botIsAdmin(sock, { participants: [{ id: "999@lid", admin: "admin" }] }), true);
    assert.equal(slowmode.botIsAdmin(sock, { participants: [{ id: "999@lid", admin: null }] }), false);
});
