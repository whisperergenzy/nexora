const test = require("node:test");
const assert = require("node:assert/strict");
const world = require("../lib/world-chain");

test("normalizes accents, punctuation and case", () => {
    assert.equal(world.normalize("  São-Paulo! "), "sao paulo");
});

test("accepts known geographical places and checks the required last-letter chain", () => {
    const first = world.validateAnswer("Cameroon");
    assert.equal(first.ok, true);
    assert.equal(first.place.category, "country");

    const next = world.validateAnswer("Nigeria", "n", ["Cameroon"]);
    assert.equal(next.ok, true);

    const wrong = world.validateAnswer("France", "n", ["Cameroon"]);
    assert.equal(wrong.ok, false);
    assert.equal(wrong.reason, "wrong_letter");
});

test("rejects unknown and repeated places including aliases", () => {
    assert.equal(world.validateAnswer("Atlantis").reason, "unknown");
    assert.equal(world.validateAnswer("USA", null, ["United States"]).reason, "duplicate");
});

test("creates a lobby, joins players and enforces the minimum to start", () => {
    const game = world.createGame("group@g.us", "host", "Host");
    assert.equal(game.status, "lobby");
    assert.equal(world.startGame({ sendMessage: async () => ({}) }, { game }).reason, "need_players");
    assert.equal(world.joinGame(game, "guest", "Guest").ok, true);
    assert.equal(world.joinGame(game, "guest", "Guest").reason, "already_joined");
    assert.equal(game.players.length, 2);
});

test("turn order advances and score formatting includes lives", () => {
    const game = world.createGame("group@g.us", "host", "Host");
    world.joinGame(game, "guest", "Guest");
    game.status = "active";
    assert.equal(world.currentPlayer(game).id, "host");
    game.players[0].lives = 0;
    assert.equal(world.currentPlayer(game).id, "guest");
    assert.match(world.formatScores(game), /Guest/);
});

test("advance skips eliminated players without skipping the next active player", () => {
    const game = world.createGame("group@g.us", "host", "Host");
    world.joinGame(game, "guest", "Guest");
    world.joinGame(game, "third", "Third");
    game.status = "active";
    game.players[0].lives = 0;
    world.advance(game, "host");
    assert.equal(world.currentPlayer(game).id, "guest");
    world.advance(game, "guest");
    assert.equal(world.currentPlayer(game).id, "third");
});

test("World Chain command is explicitly public", () => {
    const command = require("../commands/fun/world");
    assert.equal(command.name, "world");
    assert.equal(command.permission, "public");
});
