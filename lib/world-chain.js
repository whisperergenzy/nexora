const fs = require("fs");
const path = require("path");
const session = require("./session");

const TURN_MS = 20_000;
const GAME_TTL_MS = 2 * 60 * 60 * 1000;
const STARTING_LIVES = 3;
const MAX_PLAYERS = 20;
const timers = new Map();
let placeIndex;

function normalize(value = "") {
    return String(value)
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/&/g, " and ")
        .replace(/[^a-z0-9]+/g, " ")
        .trim()
        .replace(/\s+/g, " ");
}

function getPlaceIndex() {
    if (placeIndex) return placeIndex;
    const records = JSON.parse(fs.readFileSync(
        path.join(__dirname, "..", "data", "world-places.json"),
        "utf8"
    ));
    placeIndex = new Map();
    for (const record of records) {
        const [name, category, aliases = []] = record;
        const place = { name, category, key: normalize(name) };
        for (const label of [name, ...aliases]) {
            const key = normalize(label);
            if (key && !placeIndex.has(key)) placeIndex.set(key, place);
        }
    }
    return placeIndex;
}

function validateAnswer(answer, requiredLetter = null, used = []) {
    const key = normalize(answer);
    if (!key) return { ok: false, reason: "empty" };
    const place = getPlaceIndex().get(key);
    if (!place) return { ok: false, reason: "unknown" };
    const usedKeys = new Set(used.map(normalize));
    if (usedKeys.has(place.key)) return { ok: false, reason: "duplicate", place };
    if (requiredLetter && !place.key.startsWith(normalize(requiredLetter))) {
        return { ok: false, reason: "wrong_letter", place };
    }
    return { ok: true, place };
}

function createGame(chat, hostId, hostName) {
    return {
        chat,
        hostId,
        status: "lobby",
        players: [{
            id: hostId,
            name: hostName || hostId,
            score: 0,
            lives: STARTING_LIVES,
            streak: 0
        }],
        used: [],
        lastPlace: null,
        requiredLetter: null,
        currentPlayerId: hostId,
        turn: 0,
        turnStartedAt: null,
        turnExpires: null,
        createdAt: Date.now()
    };
}

function activePlayers(game) {
    return game.players.filter(player => player.lives > 0);
}

function currentPlayer(game) {
    const players = activePlayers(game);
    if (!players.length) return null;
    return players.find(player => player.id === game.currentPlayerId) || players[0];
}

function findPlayer(game, id) {
    return game.players.find(player => player.id === id);
}

function leaderboardFile() {
    return path.join(__dirname, "..", "data", "world-chain-leaderboard.json");
}

function readLeaderboard() {
    try {
        const value = JSON.parse(fs.readFileSync(leaderboardFile(), "utf8"));
        return value && typeof value === "object" && !Array.isArray(value) ? value : {};
    } catch {
        return {};
    }
}

function writeLeaderboard(data) {
    try {
        const file = leaderboardFile();
        fs.mkdirSync(path.dirname(file), { recursive: true });
        const temp = file + ".tmp";
        fs.writeFileSync(temp, JSON.stringify(data, null, 2) + "\n");
        fs.renameSync(temp, file);
    } catch (error) {
        console.error("[WORLD CHAIN] Could not save leaderboard:", error.message);
    }
}

function recordScore(player, points) {
    const board = readLeaderboard();
    const entry = board[player.id] || { name: player.name, score: 0, wins: 0, games: 0 };
    entry.name = player.name || entry.name;
    entry.score += points;
    board[player.id] = entry;
    writeLeaderboard(board);
}

function recordGameResult(game, winner) {
    const board = readLeaderboard();
    for (const player of game.players) {
        const entry = board[player.id] || { name: player.name, score: 0, wins: 0, games: 0 };
        entry.name = player.name || entry.name;
        entry.games += 1;
        if (winner && player.id === winner.id) {
            entry.wins += 1;
            entry.score += 50;
            player.score += 50;
        }
        board[player.id] = entry;
    }
    writeLeaderboard(board);
}

function clearTimer(chat) {
    const timer = timers.get(chat);
    if (timer) clearTimeout(timer);
    timers.delete(chat);
}

function finish(sock, sessionRef, winner = null, reason = "finished") {
    const game = sessionRef.game;
    if (game.status === "finished") return;
    const wasStarted = game.status === "active";
    game.status = "finished";
    clearTimer(game.chat);
    if (wasStarted) recordGameResult(game, winner);
    const text = winner
        ? `🏆 *WORLD CHAIN — GAME OVER*\n\nWinner: *${winner.name}* (+50 points)\nFinal score: ${winner.score}\n\nUse .world leaderboard to see the rankings.`
        : `🌍 *WORLD CHAIN — GAME ENDED*\n\n${reason}`;
    session.deleteIfCurrent(game.chat, sessionRef);
    sock.sendMessage(game.chat, { text }).catch(error => {
        console.error("[WORLD CHAIN] Could not send game result:", error.message);
    });
}

function scheduleTurn(sock, sessionRef) {
    const game = sessionRef.game;
    clearTimer(game.chat);
    if (game.status !== "active") return;
    const player = currentPlayer(game);
    if (!player) return finish(sock, sessionRef, null, "No players remain.");
    game.turnStartedAt = Date.now();
    game.turnExpires = game.turnStartedAt + TURN_MS;
    const expectedTurn = game.turn;
    const timer = setTimeout(async () => {
        if (session.get(game.chat) !== sessionRef || game.status !== "active" || game.turn !== expectedTurn) return;
        player.lives = Math.max(0, player.lives - 1);
        player.streak = 0;
        const eliminated = player.lives === 0;
        advance(game, player.id);
        const remaining = activePlayers(game);
        if (remaining.length <= 1) {
            return finish(sock, sessionRef, remaining[0] || null, `${player.name} ran out of lives.`);
        }
        await sock.sendMessage(game.chat, {
            text: `⏰ Time is up, @${player.id.split("@")[0]}! ${eliminated ? "You are eliminated." : `You have ${player.lives} lives left.`}\n\nNext: *${currentPlayer(game).name}*\nRequired letter: *${game.requiredLetter || "Any"}*`,
            mentions: [player.id]
        }).catch(() => {});
        scheduleTurn(sock, sessionRef);
    }, TURN_MS);
    if (typeof timer.unref === "function") timer.unref();
    timers.set(game.chat, timer);
}

function advance(game, fromId) {
    const players = game.players;
    if (!players.length) return;
    const index = players.findIndex(player => player.id === fromId);
    for (let offset = 1; offset <= players.length; offset++) {
        const candidate = players[(Math.max(index, 0) + offset) % players.length];
        if (candidate.lives > 0) {
            game.currentPlayerId = candidate.id;
            break;
        }
    }
    game.turn += 1;
}

function joinGame(game, id, name) {
    if (game.status !== "lobby") return { ok: false, reason: "already_started" };
    if (findPlayer(game, id)) return { ok: false, reason: "already_joined" };
    if (game.players.length >= MAX_PLAYERS) return { ok: false, reason: "full" };
    game.players.push({ id, name: name || id, score: 0, lives: STARTING_LIVES, streak: 0 });
    return { ok: true };
}

function startGame(sock, sessionRef) {
    const game = sessionRef.game;
    if (game.status !== "lobby") return { ok: false, reason: "already_started" };
    if (game.players.length < 2) return { ok: false, reason: "need_players" };
    game.status = "active";
    game.currentPlayerId = game.players[0].id;
    game.turn = 0;
    scheduleTurn(sock, sessionRef);
    return { ok: true };
}

function submitAnswer(sock, msg, sessionRef, rawAnswer) {
    const game = sessionRef.game;
    if (game.status !== "active") return;
    const identity = require("./identity");
    const senderId = identity.getSender(msg);
    const player = currentPlayer(game);
    if (!player || player.id !== senderId) return;
    if (Date.now() > game.turnExpires) {
        player.lives = Math.max(0, player.lives - 1);
        player.streak = 0;
        advance(game, player.id);
        if (activePlayers(game).length <= 1) {
            finish(sock, sessionRef, activePlayers(game)[0] || null);
            return;
        }
        scheduleTurn(sock, sessionRef);
        sock.sendMessage(game.chat, { text: `⏰ Your time expired. ${player.lives ? `Lives left: ${player.lives}.` : "You are eliminated."}` }).catch(() => {});
        return;
    }

    const result = validateAnswer(rawAnswer, game.requiredLetter, game.used);
    if (!result.ok) {
        const messages = {
            empty: "Send a place name.",
            unknown: "I don't recognize that place yet. Try a country, city, river, lake, mountain, island, desert or landmark from the World Chain place list.",
            duplicate: "That place has already been used in this game.",
            wrong_letter: `That place must begin with *${game.requiredLetter}*.`
        };
        sock.sendMessage(game.chat, { text: `❌ ${messages[result.reason]}` }).catch(() => {});
        return;
    }

    const elapsed = Date.now() - game.turnStartedAt;
    const points = 10 + (elapsed <= 5_000 ? 5 : 0);
    player.score += points;
    player.streak += 1;
    const streakBonus = player.streak > 0 && player.streak % 5 === 0 ? 20 : 0;
    player.score += streakBonus;
    recordScore(player, points + streakBonus);
    game.used.push(result.place.name);
    game.lastPlace = result.place.name;
    game.requiredLetter = result.place.name.slice(-1).toUpperCase();
    advance(game, player.id);

    const remaining = activePlayers(game);
    if (remaining.length <= 1) {
        finish(sock, sessionRef, remaining[0] || null);
        return;
    }
    const next = currentPlayer(game);
    const bonusText = streakBonus ? ` + ${streakBonus} streak bonus!` : "";
    const speedText = elapsed <= 5_000 ? " +5 speed bonus" : "";
    sock.sendMessage(game.chat, {
        text: `✅ *${result.place.name}* (${result.place.category}) — +${points}${speedText}${bonusText}\n\nNext player: *${next.name}*\nStart with: *${game.requiredLetter}*\n⏱️ 20 seconds | Used places: ${game.used.length}`
    }).catch(() => {});
    scheduleTurn(sock, sessionRef);
}

function leaveGame(sock, sessionRef, playerId) {
    const game = sessionRef.game;
    const player = findPlayer(game, playerId);
    if (!player || player.lives === 0) return { ok: false, reason: "not_joined" };
    const wasCurrent = currentPlayer(game)?.id === playerId;
    player.lives = 0;
    const remaining = activePlayers(game);
    if (game.hostId === playerId && remaining.length) game.hostId = remaining[0].id;
    if (game.status === "lobby") return { ok: true, ended: false };
    if (remaining.length <= 1) {
        finish(sock, sessionRef, remaining[0] || null, `${player.name} left the game.`);
        return { ok: true, ended: true };
    }
    if (wasCurrent) {
        advance(game, playerId);
        scheduleTurn(sock, sessionRef);
    }
    return { ok: true, ended: false };
}

function stopGame(sock, sessionRef, reason = "The host stopped the game.") {
    finish(sock, sessionRef, null, reason);
}

function formatScores(game) {
    return game.players
        .slice()
        .sort((a, b) => b.score - a.score)
        .map((player, index) => `${index + 1}. ${player.name} — ${player.score} pts — ${"❤️".repeat(player.lives)}`)
        .join("\n");
}

function getLeaderboard(limit = 10) {
    return Object.entries(readLeaderboard())
        .map(([id, entry]) => ({ id, ...entry }))
        .sort((a, b) => b.score - a.score)
        .slice(0, limit);
}

function isCurrentPlayer(msg, game) {
    const senderId = require("./identity").getSender(msg);
    return currentPlayer(game)?.id === senderId;
}

async function handleMessage(sock, msg, body, sessionRef) {
    const game = sessionRef.game;
    if (!isCurrentPlayer(msg, game)) return;
    if (game.status !== "active") return;
    await submitAnswer(sock, msg, sessionRef, body.trim());
}

function helpText() {
    return `🌍 *WORLD CHAIN GAME*\n\nName a geographical place. The next player must name a different place beginning with the last letter of the previous answer.\n\n*Places:* countries, cities, towns, capitals, rivers, lakes, mountains, islands, deserts and landmarks.\n\n*.world create* — Open a group lobby\n*.world join* — Join the lobby\n*.world start* — Start (host, 2+ players)\n*.world leave* — Leave the game\n*.world score* — Current scores\n*.world leaderboard* — All-time rankings\n*.world stop* — Stop (host only)\n\n20 seconds per turn • 3 lives • +10 correct • +5 fast • +20 every 5-answer streak • +50 winner.`;
}

module.exports = {
    TURN_MS, GAME_TTL_MS, STARTING_LIVES, normalize, validateAnswer,
    createGame, joinGame, startGame, submitAnswer, leaveGame, stopGame,
    currentPlayer, activePlayers, advance, formatScores, getLeaderboard,
    isCurrentPlayer, handleMessage, helpText
};
