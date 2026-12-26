const test = require("node:test");
const assert = require("node:assert/strict");

const settings = require("../lib/settings");
const session = require("../lib/session");

// Keep the real database untouched.
const store = { global: {} };
settings.get = group => store[group] || {};
settings.set = (group, key, value) => { (store[group] ||= {})[key] = value; };

const handler = require("../handler");
const toggle = require("../lib/command-toggle");
handler.loadCommands();

const jid = "group@g.us";

function setup() {
    const sent = [];
    const removed = [];
    const sock = {
        user: { id: "999@s.whatsapp.net" },
        sendMessage: async (to, content) => { sent.push(content.text); },
        groupParticipantsUpdate: async (to, ids) => { removed.push(...ids); },
        groupMetadata: async () => ({ participants: [
            { id: "999@s.whatsapp.net", admin: "admin" },
            { id: "111@s.whatsapp.net" }
        ] })
    };
    global.sock = sock;
    const send = text => handler.handleMessage(sock, {
        key: { remoteJid: jid, fromMe: true },
        message: { conversation: text }
    });
    return { sent, removed, send };
}

test("a disabled command does not run until enabled again", async () => {
    const { sent, send } = setup();
    let runs = 0;
    handler.commands.set("toggleprobe", { name: "toggleprobe", aliases: ["tp"], execute: async () => { runs++; } });

    await send(".disable .toggleprobe");
    assert.equal(toggle.isDisabled("toggleprobe"), true);
    await send(".toggleprobe");
    assert.equal(runs, 0);
    assert.match(sent.at(-1), /\.enable toggleprobe/);

    await send(".enable=toggleprobe");
    await send(".toggleprobe");
    assert.equal(runs, 1);
    handler.commands.delete("toggleprobe");
});

test("disable and enable cannot be disabled", async () => {
    const { send } = setup();
    await send(".disable enable");
    await send(".disable disable");
    assert.deepEqual(toggle.list(), []);
});

test("disabling kickall cancels a pending confirmation", async () => {
    const { removed, send } = setup();
    session.set(jid, { type: "kickall", initiator: "999", members: [{ id: "111@s.whatsapp.net" }], expires: Date.now() + 30000 });
    await send(".disable kickall");
    await send("yes");
    assert.deepEqual(removed, []);
    assert.equal(session.get(jid), undefined);
    await send(".enable kickall");
});
