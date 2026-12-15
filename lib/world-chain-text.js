const COMMAND_PATTERN = /\\.world(?:chain)?(?:\\s+(?:create|join|start|leave|score|leaderboard|stop|help))?/gi;
const PROTECTED_PATTERN = /({[^{}]*}|\\.world(?:chain)?(?:\\s+(?:create|join|start|leave|score|leaderboard|stop|help))?)/gi;

function styleWorldText(value) {
    return String(value).split(PROTECTED_PATTERN).map((part) => {
        if (/^\\{[^{}]*\\}$/.test(part) || COMMAND_PATTERN.test(part)) {
            COMMAND_PATTERN.lastIndex = 0;
            return part;
        }
        COMMAND_PATTERN.lastIndex = 0;
        return Array.from(part).map((character) => {
            const decomposed = Array.from(character.normalize("NFD"));
            const base = decomposed[0];
            const marks = decomposed.slice(1).join("");
            if (base >= "A" && base <= "Z") {
                return String.fromCodePoint(0x1D468 + base.charCodeAt(0) - 65) + marks;
            }
            if (base >= "a" && base <= "z") {
                return String.fromCodePoint(0x1D482 + base.charCodeAt(0) - 97) + marks;
            }
            return character;
        }).join("");
    }).join("");
}

function sendWorldMessage(sock, chat, payload) {
    return sock.sendMessage(chat, {
        ...payload,
        text: styleWorldText(payload.text)
    });
}

module.exports = { styleWorldText, sendWorldMessage };
