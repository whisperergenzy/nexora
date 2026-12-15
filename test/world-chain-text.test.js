const test = require("node:test");
const assert = require("node:assert/strict");
const { styleWorldText } = require("../lib/world-chain-text");

test("styles all ordinary World Chain message text in Mathematical Bold Italic", () => {
    const styled = styleWorldText("Solo los administradores pueden usar este comando.");
    assert.equal(styled, "𝑺𝒐𝒍𝒐 𝒍𝒐𝒔 𝒂𝒅𝒎𝒊𝒏𝒊𝒔𝒕𝒓𝒂𝒅𝒐𝒓𝒆𝒔 𝒑𝒖𝒆𝒅𝒆𝒏 𝒖𝒔𝒂𝒓 𝒆𝒔𝒕𝒆 𝒄𝒐𝒎𝒂𝒏𝒅𝒐.");
});

test("preserves placeholders and runnable World Chain commands", () => {
    const styled = styleWorldText("Next player: {next}. Use *.world leaderboard*.");
    assert.equal(styled, "𝑵𝒆𝒙𝒕 𝒑𝒍𝒂𝒚𝒆𝒓: {next}. 𝑼𝒔𝒆 *.world leaderboard*.");
});

test("styles dynamic names and accented text without changing existing mathematical letters", () => {
    const styled = styleWorldText("¡Se acabó el tiempo, José! 𝑾𝑶𝑹𝑳𝑫");
    assert.match(styled, /𝑺𝒆/);
    assert.match(styled, /𝑱𝒐́𝒔𝒆́/);
    assert.ok(styled.endsWith("𝑾𝑶𝑹𝑳𝑫"));
});
