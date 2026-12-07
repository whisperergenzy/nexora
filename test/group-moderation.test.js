const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const file = path.join(__dirname, "../database/group-moderation.json");
const group = "test-group@g.us";

test("group moderation audit records, summarizes and limits events", () => {
    const existed = fs.existsSync(file);
    const original = existed ? fs.readFileSync(file) : null;
    try {
        if (existed) fs.unlinkSync(file);
        const audit = require("../lib/groupModeration");
        audit.record(group, { type: "antilink.warn", actor: "admin@s.whatsapp.net", target: "member@s.whatsapp.net", reason: "link detected" });
        audit.record(group, { type: "antispam.delete", actor: "member@s.whatsapp.net" });
        assert.equal(audit.list(group, 10).length, 2);
        assert.equal(audit.list(group, 1)[0].type, "antispam.delete");
        assert.equal(audit.summary(group).total, 2);
        assert.equal(audit.summary(group).byType["antilink.warn"], 1);
        for (let i = 0; i < 205; i++) audit.record(group, { type: "test.event" });
        assert.equal(audit.list(group, 50).length, 50);
        assert.equal(audit.summary(group).total, audit.MAX_EVENTS_PER_GROUP);
    } finally {
        try {
            if (fs.existsSync(file)) fs.unlinkSync(file);
            if (existed) {
                fs.mkdirSync(path.dirname(file), { recursive: true });
                fs.writeFileSync(file, original);
            }
        } catch (error) {
            throw error;
        }
    }
});

test("group moderation audit rejects non-group IDs and empty event types", () => {
    const audit = require("../lib/groupModeration");
    assert.equal(audit.record("person@s.whatsapp.net", { type: "warn" }), null);
    assert.throws(() => audit.record(group, {}), /event type/);
});
