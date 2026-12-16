const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const handler = require("../handler");
const eventHandler = require("../eventHandler");
const settings = require("../lib/settings");
const scheduler = require("../lib/scheduler");
const session = require("../lib/session");
const scheduleCommand = require("../commands/owner/schedule");
const clearCommand = require("../commands/owner/clear");
const facebookCommand = require("../commands/media/facebook");
const tiktokCommand = require("../commands/media/tiktok");

test("command loader loads a valid command and skips malformed modules", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nexora-commands-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const commandName = "test-loader-" + process.pid;
  const alias = commandName + "-alias";
  fs.writeFileSync(path.join(dir, "valid.js"), `module.exports = { name: ${JSON.stringify(commandName)}, aliases: [${JSON.stringify(alias)}], execute() {} };`);
  fs.writeFileSync(path.join(dir, "invalid.js"), "module.exports = { name: 'broken' }");
  fs.writeFileSync(path.join(dir, "syntax-error.js"), "module.exports = {");
  handler.loadCommands(dir);
  assert.equal(handler.commands.get(commandName)?.name, commandName);
  assert.equal(handler.commands.get(alias)?.name, commandName);
  t.after(() => {
    handler.commands.delete(commandName);
    handler.commands.delete(alias);
  });
});

test("admin permission check denies private chats and metadata failures", async () => {
  assert.equal(await handler.isAdmin({ groupMetadata: async () => ({ participants: [] }) }, { key: { remoteJid: "123@s.whatsapp.net" } }), false);
  assert.equal(await handler.isAdmin({ groupMetadata: async () => { throw new Error("offline"); } }, { key: { remoteJid: "group@g.us", participant: "123@s.whatsapp.net" } }), false);
});

test("admin permission check recognizes admin and rejects non-admin", async () => {
  const sock = { groupMetadata: async () => ({ participants: [{ id: "123:4@s.whatsapp.net", admin: "admin" }, { id: "456@s.whatsapp.net" }] }) };
  assert.equal(await handler.isAdmin(sock, { key: { remoteJid: "group@g.us", participant: "123@s.whatsapp.net" } }), true);
  assert.equal(await handler.isAdmin(sock, { key: { remoteJid: "group@g.us", participant: "456@s.whatsapp.net" } }), false);
});

test("admin permission check recognizes phone-number alternate for LID sender", async () => {
  const sock = {
    groupMetadata: async () => ({
      participants: [
        { id: "15551234567@s.whatsapp.net", admin: "admin" }
      ]
    })
  };
  const msg = {
    key: {
      remoteJid: "group@g.us",
      participant: "opaque-user@lid",
      remoteJidAlt: "15551234567@s.whatsapp.net"
    }
  };

  assert.equal(await handler.isAdmin(sock, msg), true);
});

test("event dispatch continues after a failing event handler", async () => {
  const trigger = "test.behavioral." + process.pid;
  let laterRan = false;
  eventHandler.events[trigger] = [
    { name: "throws", execute: async () => { throw new Error("expected test failure"); } },
    { name: "continues", execute: async () => { laterRan = true; } }
  ];
  try {
    await eventHandler.runEvents(trigger);
    assert.equal(laterRan, true);
  } finally {
    delete eventHandler.events[trigger];
  }
});

test("settings merge fills defaults and preserves custom values", () => {
  const merged = settings.mergeDefaults({ global: { autotyping: true, customFlag: "kept" }, customGroup: { enabled: true } });
  assert.equal(merged.global.autotyping, true);
  assert.equal(merged.global.autoread, false);
  assert.equal(merged.global.customFlag, "kept");
  assert.deepEqual(merged.customGroup, { enabled: true });
});

test("settings merge safely handles invalid root types", () => {
  for (const invalid of [null, [], "bad", 42]) {
    const merged = settings.mergeDefaults(invalid);
    assert.deepEqual(merged.global, settings.DEFAULTS.global);
  }
});

test("scheduler stop clears its timer and connection reference", () => {
  scheduler.start(null);
  assert.equal(scheduler.isRunning(), true);
  scheduler.stop();
  assert.equal(scheduler.isRunning(), false);
});

test("stale session timeout cannot delete a newer session", () => {
  const chat = "15550001111@s.whatsapp.net";
  const oldSession = { type: "kickall" };
  const newSession = { type: "kickall" };

  session.set(chat, oldSession);
  session.set(chat, newSession);

  assert.equal(session.deleteIfCurrent(chat, oldSession), false);
  assert.equal(session.get(chat), newSession);
  assert.equal(session.deleteIfCurrent(chat, newSession), true);
  assert.equal(session.has(chat), false);
});


test("interactive session authorization fails closed without a matching initiator", () => {
  assert.equal(handler.isSessionInitiator(null, "15550001111"), false);
  assert.equal(handler.isSessionInitiator({ type: "media_quality" }, "15550001111"), false);
  assert.equal(handler.isSessionInitiator({ type: "media_quality", initiator: "15550002222" }, "15550001111"), false);
  assert.equal(handler.isSessionInitiator({ type: "media_quality", initiator: "15550001111" }, "15550001111"), true);
});

test("Facebook and TikTok quality sessions record their initiating sender", async (t) => {
  const chat = "15550001111@s.whatsapp.net";
  const sender = "15550001111";
  const sock = { sendMessage: async () => ({}) };
  const msg = { key: { remoteJid: chat } };
  t.after(() => session.delete(chat));

  await facebookCommand.execute(sock, msg, ["https://www.facebook.com/watch/?v=123"]);
  assert.equal(session.get(chat)?.type, "media_quality");
  assert.equal(session.get(chat)?.command, "facebook");
  assert.equal(session.get(chat)?.initiator, sender);

  // Phase 4 prevents one active interaction from overwriting another.
  // End the Facebook test session before starting the TikTok test session.
  session.delete(chat);

  await tiktokCommand.execute(sock, msg, ["https://www.tiktok.com/@user/video/123"]);
  assert.equal(session.get(chat)?.type, "media_quality");
  assert.equal(session.get(chat)?.command, "tiktok");
  assert.equal(session.get(chat)?.initiator, sender);
});


test("clear confirmation session records its initiator and expiry", async (t) => {
  const chat = "15550003333@s.whatsapp.net";
  t.after(() => session.delete(chat));

  await clearCommand.execute(
    { sendMessage: async () => ({}) },
    { key: { remoteJid: chat } }
  );

  const current = session.get(chat);
  const checkedAt = Date.now();
  assert.equal(current?.type, "clear");
  assert.equal(current?.initiator, "15550003333");
  assert.ok(current.expires >= checkedAt);
  assert.ok(current.expires <= checkedAt + 5 * 60 * 1000);
});

test("interactive schedule session records the initiating owner", async (t) => {
  const chat = "15550001111@s.whatsapp.net";
  const previousSock = global.sock;
  global.sock = { user: { id: "15550001111@s.whatsapp.net" } };
  t.after(() => {
    session.delete(chat);
    if (previousSock === undefined) delete global.sock;
    else global.sock = previousSock;
  });

  await scheduleCommand.execute(
    { sendMessage: async () => ({}) },
    { key: { remoteJid: chat, fromMe: true } },
    []
  );

  assert.equal(session.get(chat)?.type, "schedule");
  assert.equal(session.get(chat)?.initiator, "15550001111");
});


test("new interactive sessions cannot overwrite an unexpired session", () => {
  const chat = "15550004444@s.whatsapp.net";
  const existing = { type: "schedule", expires: Date.now() + 60_000 };
  const replacement = { type: "clear", expires: Date.now() + 60_000 };

  assert.equal(session.start(chat, existing), true);
  assert.equal(session.start(chat, replacement), false);
  assert.equal(session.get(chat), existing);
  assert.equal(session.deleteIfCurrent(chat, existing), true);
});

test("expired interactive sessions are replaced when a new session starts", () => {
  const chat = "15550005555@s.whatsapp.net";
  const expired = { type: "media_quality", expires: Date.now() - 1 };
  const replacement = { type: "clear", expires: Date.now() + 60_000 };

  session.set(chat, expired);
  assert.equal(session.start(chat, replacement), true);
  assert.equal(session.get(chat), replacement);
  session.delete(chat);
});

test("sessions without an expiry cannot be silently overwritten", () => {
  const chat = "15550006666@s.whatsapp.net";
  const existing = { type: "legacy" };
  session.set(chat, existing);

  assert.equal(session.start(chat, { type: "replacement", expires: Date.now() + 60_000 }), false);
  assert.equal(session.get(chat), existing);
  session.delete(chat);
});
