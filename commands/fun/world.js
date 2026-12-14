const session = require("../../lib/session");
const identity = require("../../lib/identity");
const world = require("../../lib/world-chain");

module.exports = {
    name: "world",
    aliases: ["worldchain"],
    description: "Play the World Chain geography game",
    category: "fun",
    permission: "public",

    async execute(sock, msg, args) {
        const chat = msg.key.remoteJid;
        const senderId = identity.getSender(msg);
        const senderName = msg.pushName || senderId;
        const subcommand = String(args[0] || "help").toLowerCase();
        let current = session.get(chat);

        if (subcommand === "help") {
            return sock.sendMessage(chat, { text: world.helpText() });
        }

        if (subcommand === "create") {
            if (!chat.endsWith("@g.us")) {
                return sock.sendMessage(chat, { text: "🌍 World Chain multiplayer games can only be created in a WhatsApp group." });
            }
            if (current?.type === "world_chain") {
                return sock.sendMessage(chat, { text: "A World Chain lobby or game is already active in this group." });
            }
            const game = world.createGame(chat, senderId, senderName);
            const sessionRef = {
                type: "world_chain",
                initiator: senderId,
                expires: Date.now() + world.GAME_TTL_MS,
                game
            };
            if (!session.start(chat, sessionRef)) {
                return sock.sendMessage(chat, { text: "Finish or cancel the current interactive session before creating a game." });
            }
            return sock.sendMessage(chat, {
                text: `🌍 *WORLD CHAIN LOBBY OPENED*\n\nHost: *${senderName}*\nPlayers: 1/${20}\n\nOther players: send *.world join*\nHost: send *.world start* when at least 2 players have joined.\n\nUse *.world help* for the rules.`
            });
        }

        if (!current || current.type !== "world_chain") {
            if (subcommand === "leaderboard") {
                const board = world.getLeaderboard();
                const text = board.length
                    ? board.map((entry, index) => `${index + 1}. ${entry.name} — ${entry.score} pts — ${entry.wins} wins`).join("\n")
                    : "No World Chain scores recorded yet.";
                return sock.sendMessage(chat, { text: `🏆 *WORLD CHAIN LEADERBOARD*\n\n${text}` });
            }
            return sock.sendMessage(chat, { text: "No World Chain game is active here. Use *.world create* to open a lobby." });
        }

        const game = current.game;
        if (subcommand === "join") {
            const result = world.joinGame(game, senderId, senderName);
            const messages = {
                already_started: "This game has already started.",
                already_joined: "You are already in this lobby.",
                full: "This lobby is full (20 players maximum)."
            };
            if (!result.ok) return sock.sendMessage(chat, { text: messages[result.reason] });
            return sock.sendMessage(chat, { text: `✅ *${senderName}* joined World Chain! Players: ${game.players.length}/20.` });
        }

        if (subcommand === "start") {
            if (senderId !== game.hostId) {
                return sock.sendMessage(chat, { text: "Only the game host can start World Chain." });
            }
            const result = world.startGame(sock, current);
            if (!result.ok) {
                return sock.sendMessage(chat, { text: result.reason === "need_players" ? "At least 2 players are required. Invite the group with *.world join*." : "This game has already started." });
            }
            const first = world.currentPlayer(game);
            return sock.sendMessage(chat, {
                text: `🌍 *WORLD CHAIN STARTED!*\n\nPlayers: ${game.players.length}\nFirst turn: *${first.name}*\nFirst answer can be any valid geographical place.\n⏱️ 20 seconds per turn.\n\nSend your place name as a normal group message!`
            });
        }

        if (subcommand === "leave") {
            const result = world.leaveGame(sock, current, senderId);
            if (!result.ok) return sock.sendMessage(chat, { text: "You are not an active player in this game." });
            if (!result.ended) return sock.sendMessage(chat, { text: `${senderName} left World Chain.` });
            return;
        }

        if (subcommand === "stop") {
            if (senderId !== game.hostId) {
                return sock.sendMessage(chat, { text: "Only the game host can stop World Chain." });
            }
            world.stopGame(sock, current);
            return;
        }

        if (subcommand === "score") {
            return sock.sendMessage(chat, {
                text: `🌍 *WORLD CHAIN SCORES*\n\nStatus: ${game.status}\nLast place: ${game.lastPlace || "Not started"}\nRequired letter: ${game.requiredLetter || "Any"}\n\n${world.formatScores(game)}`
            });
        }

        if (subcommand === "leaderboard") {
            const board = world.getLeaderboard();
            const text = board.length
                ? board.map((entry, index) => `${index + 1}. ${entry.name} — ${entry.score} pts — ${entry.wins} wins`).join("\n")
                : "No World Chain scores recorded yet.";
            return sock.sendMessage(chat, { text: `🏆 *WORLD CHAIN LEADERBOARD*\n\n${text}` });
        }

        return sock.sendMessage(chat, { text: world.helpText() });
    }
};
