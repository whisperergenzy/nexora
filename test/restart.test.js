const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const settings = require("../lib/settings");
const store = { global: {} };
settings.get = group => store[group] || {};
settings.set = (group, key, value) => { (store[group] ||= {})[key] = value; };

const restart = require("../lib/restart");
const command = require("../commands/owner/restart");

test("supervisor starts the script again after the restart exit code", t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nexora-supervisor-"));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const counter = path.join(dir, "runs");
    const script = path.join(dir, "bot.js");
    const launcher = path.join(dir, "launch.js");

    fs.writeFileSync(script, `
        const fs = require("fs");
        fs.appendFileSync(${JSON.stringify(counter)}, "x");
        process.exit(fs.readFileSync(${JSON.stringify(counter)}, "utf8").length < 2 ? 75 : 0);
    `);
    fs.writeFileSync(launcher, `require(${JSON.stringify(require.resolve("../lib/supervisor"))}).run(${JSON.stringify(script)});`);

    execFileSync(process.execPath, [launcher], { timeout: 10000 });
    assert.equal(fs.readFileSync(counter, "utf8"), "xx");
});

test("restart runs once per message and confirms after reconnecting", async () => {
    const sent = [];
    const sock = { sendMessage: async (jid, content) => { sent.push([jid, content.text]); } };
    const msg = { key: { remoteJid: "1@s.whatsapp.net", id: "ABC" } };
    let restarts = 0;
    process.env.NEXORA_SUPERVISED = "1";
    restart.onRestart(() => { restarts++; });

    await command.execute(sock, msg);
    await command.execute(sock, msg);
    assert.equal(restarts, 1);

    await restart.announce(sock);
    await restart.announce(sock);
    assert.equal(sent.length, 2);
    delete process.env.NEXORA_SUPERVISED;
});
