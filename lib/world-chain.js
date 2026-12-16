const fs = require("fs");
const path = require("path");
const session = require("./session");
const { t } = require("./lang");
const { sendWorldMessage } = require("./world-chain-text");

function tr(chat, key, values = {}) {
    return Object.entries(values).reduce((out, [name, value]) => out.replaceAll(`{${name}}`, String(value)), t(chat, `world.${key}`));
}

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

function finish(sock, sessionRef, winner = null, reason = null) {
    const game = sessionRef.game;
    if (game.status === "finished") return;
    const wasStarted = game.status === "active";
    game.status = "finished";
    clearTimer(game.chat);
    if (wasStarted) recordGameResult(game, winner);
    const text = winner
        ? tr(game.chat, "game_over", { winner: winner.name, score: winner.score })
        : tr(game.chat, "game_ended", { reason: reason || t(game.chat, "world.finished_reason") });
    session.deleteIfCurrent(game.chat, sessionRef);
    sendWorldMessage(sock, game.chat, { text }).catch(error => {
        console.error("[WORLD CHAIN] Could not send game result:", error.message);
    });
}

async function expireTurn(sock, sessionRef, expectedTurn) {
    const game = sessionRef.game;
    if (
        session.get(game.chat) !== sessionRef ||
        game.status !== "active" ||
        game.turn !== expectedTurn
    ) return false;

    const player = currentPlayer(game);
    if (!player) {
        finish(sock, sessionRef, null, t(game.chat, "world.no_players"));
        return true;
    }

    // Claim this turn exactly once before any asynchronous message send.
    clearTimer(game.chat);
    player.lives = Math.max(0, player.lives - 1);
    player.streak = 0;
    const eliminated = player.lives === 0;
    advance(game, player.id);

    const remaining = activePlayers(game);
    if (remaining.length <= 1) {
        finish(sock, sessionRef, remaining[0] || null, tr(game.chat, "ran_out_of_lives", { player: player.name }));
        return true;
    }

    await sendWorldMessage(sock, game.chat, {
        text: tr(game.chat, "time_up", { player: player.id.split("@")[0], state: eliminated ? t(game.chat, "world.eliminated") : tr(game.chat, "answer_lives", { lives: player.lives }), next: currentPlayer(game).name, letter: game.requiredLetter || t(game.chat, "world.any") }),
        mentions: [player.id]
    }).catch(() => {});
    scheduleTurn(sock, sessionRef);
    return true;
}

function scheduleTurn(sock, sessionRef) {
    const game = sessionRef.game;
    clearTimer(game.chat);
    if (game.status !== "active") return;
    const player = currentPlayer(game);
    if (!player) return finish(sock, sessionRef, null, t(game.chat, "world.no_players"));
    game.turnStartedAt = Date.now();
    game.turnExpires = game.turnStartedAt + TURN_MS;
    const expectedTurn = game.turn;
    const timer = setTimeout(() => {
        void expireTurn(sock, sessionRef, expectedTurn);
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

async function submitAnswer(sock, msg, sessionRef, rawAnswer) {
    const game = sessionRef.game;
    if (game.status !== "active") return;
    const identity = require("./identity");
    const senderId = identity.getSender(msg);
    const player = currentPlayer(game);
    if (!player || player.id !== senderId) return;
    if (Date.now() >= game.turnExpires) {
        await expireTurn(sock, sessionRef, game.turn);
        return;
    }

    const result = validateAnswer(rawAnswer, game.requiredLetter, game.used);
    if (!result.ok) {
        const messages = {
            empty: t(game.chat, "world.send_place"),
            unknown: t(game.chat, "world.unknown_place"),
            duplicate: t(game.chat, "world.duplicate"),
            wrong_letter: tr(game.chat, "wrong_letter", { letter: game.requiredLetter })
        };
        sendWorldMessage(sock, game.chat, { text: `❌ ${messages[result.reason]}` }).catch(() => {});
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
    sendWorldMessage(sock, game.chat, {
        text: tr(game.chat, "correct", { place: result.place.name, category: result.place.category, points, speed: elapsed <= 5_000 ? t(game.chat, "world.speed_bonus") : "", streak: streakBonus ? tr(game.chat, "streak_bonus", { points: streakBonus }) : "", next: next.name, letter: game.requiredLetter, used: game.used.length })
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
        finish(sock, sessionRef, remaining[0] || null, tr(game.chat, "left_game", { player: player.name }));
        return { ok: true, ended: true };
    }
    if (wasCurrent) {
        advance(game, playerId);
        scheduleTurn(sock, sessionRef);
    }
    return { ok: true, ended: false };
}

function stopGame(sock, sessionRef, reason = null) {
    finish(sock, sessionRef, null, reason || t(sessionRef.game.chat, "world.host_stopped"));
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

function helpText(chat) {
    return [
        "help_title", "help_intro", "help_places", "help_create",
        "help_join", "help_start", "help_leave", "help_score",
        "help_leaderboard", "help_stop", "help_rules"
    ].map(key => t(chat, `world.${key}`)).join("\n\n");
}

module.exports = {
    TURN_MS, GAME_TTL_MS, STARTING_LIVES, normalize, validateAnswer, expireTurn,
    createGame, joinGame, startGame, submitAnswer, leaveGame, stopGame,
    currentPlayer, activePlayers, advance, formatScores, getLeaderboard,
    isCurrentPlayer, handleMessage, helpText
};
