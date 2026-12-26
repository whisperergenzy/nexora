const test = require("node:test");
const assert = require("node:assert/strict");

const settings = require("../lib/settings");
const identity = require("../lib/identity");
const catchup = require("../lib/catchup");

// Keep the real database untouched.
const store = { global: {} };
const groups = new Map();
settings.get = group => store[group] || {};
settings.set = (group, key, value) => { (store[group] ||= {})[key] = value; };
identity.getBotOwner = () => "999";
catchup.track = (jid, name) => { groups.set(jid, name); };
catchup.name = jid => groups.get(jid) || "";
catchup.list = () => [...groups].map(([jid, name]) => ({ jid, name, count: 0 }));
catchup.clear = jid => { groups.delete(jid); return 0; };

const command = require("../commands/owner/catchup");

const G = "120363000000000001@g.us";
const OWNER = "999@s.whatsapp.net";

function setup(overrides = {}) {
    const sent = [];
    const sock = {
        groupMetadata: async () => ({ subject: "Family" }),
        sendMessage: async (jid, content) => { sent.push([jid, content.text]); },
        ...overrides
    };
    const run = (...args) => command.execute(sock, { key: { remoteJid: OWNER } }, args);
    return { sent, run };
}

test("a group can be turned on and off by JID from a private chat", async () => {
    const { sent, run } = setup();

    await run(G, "on");
    assert.equal(store[G].catchup, true);
    assert.deepEqual(sent.map(([jid]) => jid), [G, OWNER]); // notice, then confirmation
    assert.match(sent[1][1], /Family/);

    await run(G, "off");
    assert.equal(store[G].catchup, false);
    assert.equal(groups.has(G), false);
});

test("nothing is recorded for an unknown group or when the notice fails", async () => {
    for (const overrides of [
        { groupMetadata: async () => { throw new Error("not found"); } },
        { sendMessage: async jid => { if (jid === G) throw new Error("admins only"); } }
    ]) {
        delete store[G];
        await setup(overrides).run(G, "on");
        assert.equal(store[G]?.catchup, undefined);
        assert.equal(groups.has(G), false);
    }
});
