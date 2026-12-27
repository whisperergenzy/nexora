const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const file = path.join(__dirname, "../database/warns.json");
const group = "warn-test@g.us";

test("every source adds to one warning count", async t => {
    const original = fs.existsSync(file) ? fs.readFileSync(file) : null;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "{}");
    t.after(() => original ? fs.writeFileSync(file, original) : fs.rmSync(file));

    const mute = require("../lib/mute");
    const muting = t.mock.method(mute, "mute", () => {});
    const warnings = require("../lib/warning-system");
    const sock = {
        groupMetadata: async () => ({ participants: [{ id: "55@lid", phoneNumber: "237600@s.whatsapp.net" }] })
    };

    // .warn mentions the LID; a filter later reports the phone number.
    const first = await warnings.issue(sock, group, "55@lid", { messageId: "a" });
    const second = await warnings.issue(sock, group, "237600@s.whatsapp.net", { messageId: "b" });
    assert.equal(first.count, 1);
    assert.equal(second.count, 2);
    // Only the second warning mutes, under the ID the member chats with.
    assert.equal(muting.mock.callCount(), 1);
    assert.deepEqual(muting.mock.calls[0].arguments.slice(0, 2), [group, "55"]);
    // The same message caught by a second filter is not counted again.
    assert.equal(await warnings.issue(sock, group, "55@lid", { messageId: "b" }), null);
    assert.equal((await warnings.issue(sock, group, "55@lid", { messageId: "c" })).reached, true);
});
