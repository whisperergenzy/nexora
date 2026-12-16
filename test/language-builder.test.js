const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { buildLanguage, getTranslationKeys } = require("../tools/build-language");

function writeModule(file, value) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "module.exports = " + JSON.stringify(value, null, 2) + ";\n");
}

test("scanner detects literal translation keys and ignores comments and dynamic keys", () => {
    const tick = String.fromCharCode(96);
    const quote = String.fromCharCode(34);
    const source = [
        '// t("comment.line")',
        '/* t("comment.block") */',
        "const ordinary = " + quote + "t(" + quote + "not.a.call" + quote + ")" + quote + ";",
        't("single.key");',
        't(chatId, "two.argument.key");',
        't(chatId, nested(value, other), "not.supported");',
        "t(" + tick + "static.template.key" + tick + ");",
        "t(" + tick + "dynamic." + "$" + "{name}" + tick + ");"
    ].join("\n");
    assert.deepEqual([...getTranslationKeys(source)].sort(), [
        "single.key", "static.template.key", "two.argument.key"
    ]);
});

test("builder synchronizes three languages without executing command modules", (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "nexora-language-builder-"));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const language = path.join(root, "language");
    const source = path.join(language, "source");
    writeModule(path.join(language, "en.js"), { existing: "English value" });
    writeModule(path.join(language, "fr.js"), { existing: "Valeur française" });
    writeModule(path.join(language, "es.js"), { existing: "Valor español" });
    writeModule(path.join(source, "dictionary.js"), { existingCommand: "Existing command" });
    writeModule(path.join(source, "command-fr.js"), { existingCommand: "Commande existante" });
    writeModule(path.join(source, "command-es.js"), { existingCommand: "Comando existente" });

    const sideEffect = path.join(root, "command-was-executed");
    const commandFile = path.join(root, "commands", "sample.js");
    fs.mkdirSync(path.dirname(commandFile), { recursive: true });
    fs.writeFileSync(commandFile, [
        'require("node:fs").writeFileSync(' + JSON.stringify(sideEffect) + ', "bad");',
        'module.exports = { name: "sample", description: "Sample command", execute() {} };',
        't("command.translation");'
    ].join("\n"));

    const eventFile = path.join(root, "events", "sample.js");
    fs.mkdirSync(path.dirname(eventFile), { recursive: true });
    fs.writeFileSync(eventFile, 't(chatId, "event.translation");');
    const libFile = path.join(root, "lib", "sample.js");
    fs.mkdirSync(path.dirname(libFile), { recursive: true });
    fs.writeFileSync(libFile, 't("existing");');

    const report = buildLanguage(root);
    assert.equal(report.sourceFilesScanned, 3);
    assert.equal(report.commandsFound, 1);
    assert.equal(report.translationKeysFound, 3);
    assert.equal(fs.existsSync(sideEffect), false);

    const en = require(path.join(language, "en.js"));
    const fr = require(path.join(language, "fr.js"));
    const es = require(path.join(language, "es.js"));
    const dictionary = require(path.join(source, "dictionary.js"));
    const commandFr = require(path.join(source, "command-fr.js"));
    const commandEs = require(path.join(source, "command-es.js"));

    for (const key of ["command.translation", "event.translation", "existing"]) {
        assert.ok(Object.hasOwn(en, key));
        assert.ok(Object.hasOwn(fr, key));
        assert.ok(Object.hasOwn(es, key));
    }
    assert.equal(fr.existing, "Valeur française");
    assert.equal(es.existing, "Valor español");
    assert.equal(fr["event.translation"], en["event.translation"]);
    assert.equal(es["event.translation"], en["event.translation"]);
    assert.equal(dictionary.sample, "Sample command");
    assert.equal(commandFr.sample, "Sample command");
    assert.equal(commandEs.sample, "Sample command");
    assert.equal(commandFr.existingCommand, "Commande existante");
    assert.equal(commandEs.existingCommand, "Comando existente");
});
