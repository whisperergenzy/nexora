const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const settings = require("../lib/settings");

const file = path.join(__dirname, "../database/warns.json");
const group = "warn-test@g.us";

test("every source adds to one warning count", async t => {
    const original = fs.existsSync(file) ? fs.readFileSync(file) : null;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "{}");
    t.after(() => original ? fs.writeFileSync(file, original) : fs.rmSync(file));
    t.mock.method(settings, "get", () => ({ warn_limit: 3 }));

    const warnings = require("../lib/warning-system");
    const sock = {
        groupMetadata: async () => ({ participants: [{ id: "55@lid", phoneNumber: "237600@s.whatsapp.net" }] })
    };

    // .warn mentions the LID; a filter later reports the phone number.
    const first = await warnings.issue(sock, group, "55@lid", { messageId: "a" });
    const second = await warnings.issue(sock, group, "237600@s.whatsapp.net", { messageId: "b" });
    assert.equal(first.count, 1);
    assert.equal(second.count, 2);
    // The same message caught by a second filter is not counted again.
    assert.equal(await warnings.issue(sock, group, "55@lid", { messageId: "b" }), null);
    assert.equal((await warnings.issue(sock, group, "55@lid", { messageId: "c" })).reached, true);
});
