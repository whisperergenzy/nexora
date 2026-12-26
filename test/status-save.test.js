const test = require("node:test");
const assert = require("node:assert/strict");

const identity = require("../lib/identity");
identity.getBotOwner = () => "999";

const { saveStatus } = require("../lib/status-save");
const save = require("../commands/owner/save");

const key = { remoteJid: "status@broadcast", participant: "111@s.whatsapp.net" };

test("image and text statuses are copied, other content is ignored", async () => {
    const sent = [];
    const send = async payload => { sent.push(payload); };
    const download = async () => Buffer.from("image");

    assert.equal(await saveStatus({}, { key, message: { imageMessage: { caption: "hi" } } }, send, download), true);
    assert.equal(await saveStatus({}, { key, message: { extendedTextMessage: { text: "hello" } } }, send), true);
    assert.equal(await saveStatus({}, { key, message: { reactionMessage: {} } }, send), false);
    assert.equal(sent.length, 2);
    assert.match(sent[0].caption, /\+111[\s\S]*hi/);
});

test(".save copies a replied status to the owner and removes the reply", async () => {
    const sent = [];
    const sock = { sendMessage: async (jid, content) => { sent.push([jid, content]); } };
    const msg = {
        key: { remoteJid: "111@s.whatsapp.net", fromMe: true, id: "REPLY" },
        message: { extendedTextMessage: { text: ".save", contextInfo: {
            remoteJid: "status@broadcast",
            participant: "111@s.whatsapp.net",
            stanzaId: "STATUS1",
            quotedMessage: { extendedTextMessage: { text: "hello" } }
        } } }
    };

    await save.execute(sock, msg);
    assert.equal(sent[0][0], "999@s.whatsapp.net");
    assert.match(sent[0][1].text, /hello/);
    assert.deepEqual(sent[1], ["111@s.whatsapp.net", { delete: msg.key }]);
});

test(".save never writes in the other person's chat when misused", async () => {
    const sent = [];
    const sock = { sendMessage: async jid => { sent.push(jid); } };
    await save.execute(sock, { key: { remoteJid: "111@s.whatsapp.net" }, message: { conversation: ".save" } });
    assert.deepEqual(sent, ["999@s.whatsapp.net"]);
});
