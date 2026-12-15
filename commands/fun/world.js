const session = require("../../lib/session");
const identity = require("../../lib/identity");
const world = require("../../lib/world-chain");
const { t } = require("../../lib/lang");
const { sendWorldMessage } = require("../../lib/world-chain-text");

module.exports = {
    name: "world",
    aliases: ["worldchain"],
    description: "Play the World Chain geography game",
    category: "fun",
    permission: "public",

    async execute(sock, msg, args) {
        const chat = msg.key.remoteJid;
        const tr = (key) => t(chat, `world.${key}`);
        const fmt = (key, values = {}) => Object.entries(values).reduce((out, [name, value]) => out.replaceAll(`{${name}}`, String(value)), tr(key));
        const senderId = identity.getSender(msg);
        const senderName = msg.pushName || senderId;
        const subcommand = String(args[0] || "help").toLowerCase();
        let current = session.get(chat);

        if (subcommand === "help") {
            return sendWorldMessage(sock, chat, { text: world.helpText(chat) });
        }

        if (subcommand === "create") {
            if (!chat.endsWith("@g.us")) {
                return sendWorldMessage(sock, chat, { text: tr("group_only") });
            }
            if (current?.type === "world_chain") {
                return sendWorldMessage(sock, chat, { text: tr("active_exists") });
            }
            const game = world.createGame(chat, senderId, senderName);
            const sessionRef = {
                type: "world_chain",
                initiator: senderId,
                expires: Date.now() + world.GAME_TTL_MS,
                game
            };
            if (!session.start(chat, sessionRef)) {
                return sendWorldMessage(sock, chat, { text: tr("session_busy") });
            }
            return sendWorldMessage(sock, chat, {
                text: fmt("lobby_opened", { host: senderName, players: game.players.length })
            });
        }

        if (!current || current.type !== "world_chain") {
            if (subcommand === "leaderboard") {
                const board = world.getLeaderboard();
                const text = board.length
                    ? board.map((entry, index) => `${index + 1}. ${entry.name} — ${entry.score} pts — ${entry.wins} wins`).join("\n")
                    : tr("leaderboard_empty");
                return sendWorldMessage(sock, chat, { text: `${tr("leaderboard_title")}\n\n${text}` });
            }
            return sendWorldMessage(sock, chat, { text: tr("no_active") });
        }

        const game = current.game;
        if (subcommand === "join") {
            const result = world.joinGame(game, senderId, senderName);
            const messages = {
                already_started: tr("already_started"),
                already_joined: tr("already_joined"),
                full: tr("full")
            };
            if (!result.ok) return sendWorldMessage(sock, chat, { text: messages[result.reason] });
            return sendWorldMessage(sock, chat, { text: fmt("joined", { player: senderName, players: game.players.length }) });
        }

        if (subcommand === "start") {
            if (senderId !== game.hostId) {
                return sendWorldMessage(sock, chat, { text: tr("host_only_start") });
            }
            const result = world.startGame(sock, current);
            if (!result.ok) {
                return sendWorldMessage(sock, chat, { text: result.reason === "need_players" ? tr("need_players") : tr("already_started") });
            }
            const first = world.currentPlayer(game);
            return sendWorldMessage(sock, chat, {
                text: fmt("started", { players: game.players.length, player: first.name })
            });
        }

        if (subcommand === "leave") {
            const result = world.leaveGame(sock, current, senderId);
            if (!result.ok) return sendWorldMessage(sock, chat, { text: tr("not_active_player") });
            if (!result.ended) return sendWorldMessage(sock, chat, { text: fmt("left", { player: senderName }) });
            return;
        }

        if (subcommand === "stop") {
            if (senderId !== game.hostId) {
                return sendWorldMessage(sock, chat, { text: tr("host_only_stop") });
            }
            world.stopGame(sock, current);
            return;
        }

        if (subcommand === "score") {
            return sendWorldMessage(sock, chat, {
                text: `${tr("scores_title")}\n\n${tr("status")}: ${game.status}\n${tr("last_place")}: ${game.lastPlace || tr("not_started")}\n${tr("required_letter")}: ${game.requiredLetter || tr("any")}\n\n${world.formatScores(game)}`
            });
        }

        if (subcommand === "leaderboard") {
            const board = world.getLeaderboard();
            const text = board.length
                ? board.map((entry, index) => `${index + 1}. ${entry.name} — ${entry.score} pts — ${entry.wins} wins`).join("\n")
                : tr("leaderboard_empty");
            return sendWorldMessage(sock, chat, { text: `${tr("leaderboard_title")}\n\n${text}` });
        }

        return sendWorldMessage(sock, chat, { text: world.helpText(chat) });
    }
};
