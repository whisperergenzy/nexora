const test = require("node:test");
const assert = require("node:assert/strict");
const settings = require("../lib/settings");
const mute = require("../lib/mute");
const audit = require("../lib/groupModeration");

test("a muted member's messages are deleted", async t => {
    t.mock.method(settings, "get", () => ({}));
    t.mock.method(mute, "isMuted", (group, user) => user === "222" || user === "333");
    t.mock.method(audit, "record", () => {});
    const event = require("../events/moderation");

    let botRole = "admin";
    const sent = [];
    const sock = {
        user: { id: "111@s.whatsapp.net" },
        sendMessage: async (jid, content) => sent.push(content),
        groupMetadata: async () => ({ participants: [
            { id: "111@s.whatsapp.net", admin: botRole },
            { id: "222@lid" },
            { id: "333@lid", admin: "admin" },
            { id: "444@lid" }
        ] })
    };
    const message = (user, content = { conversation: "hi" }) =>
        ({ key: { remoteJid: "g@g.us", participant: `${user}@lid` }, message: content });

    await event.execute(sock, message("222"));
    assert.equal(sent.length, 1);
    assert.ok(sent[0].delete);

    await event.execute(sock, message("333")); // admin
    await event.execute(sock, message("444")); // not muted
    await event.execute(sock, message("222", { reactionMessage: {} }));
    botRole = null;
    await event.execute(sock, message("222")); // bot cannot delete
    assert.equal(sent.length, 1);
});
