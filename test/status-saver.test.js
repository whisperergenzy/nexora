const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const settings = require("../lib/settings");
settings.get = () => ({ status_saver: true });

const { createStatusSaver } = require("../lib/status-saver");

function setup(t, options = {}) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nexora-status-"));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const sent = [];
    const asked = [];
    const sock = { user: { id: "999@s.whatsapp.net" }, requestPlaceholderResend: async key => { asked.push(key.id); } };
    const saver = createStatusSaver(sock, async payload => { sent.push(payload); },
        { seenFile: path.join(dir, "seen.json"), ...options });
    return { saver, sent, asked };
}

const status = extra => ({
    key: { remoteJid: "status@broadcast", id: "S1", participant: "111@s.whatsapp.net" },
    messageTimestamp: Math.floor(Date.now() / 1000),
    ...extra
});

test("a partly decrypted status is still saved when its content arrives", async t => {
    const { saver, sent } = setup(t);

    saver.handle([status({ message: { senderKeyDistributionMessage: {} }, messageStubType: 2 })]);
    await saver.idle();
    assert.equal(sent.length, 0);

    saver.handle([status({ message: { conversation: "hello" } })]);
    saver.handle([status({ message: { conversation: "hello" } })]);
    await saver.idle();
    assert.equal(sent.length, 1);
    assert.match(sent[0].text, /hello/);
});

test("the phone is asked a limited number of times for an unreadable status", async t => {
    const { saver, asked } = setup(t, { askDelays: [5, 5] });
    saver.handle([status({ messageStubType: 2 })]);
    await new Promise(resolve => setTimeout(resolve, 60));
    assert.deepEqual(asked, ["S1", "S1"]);
});
