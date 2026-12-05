const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const COMMANDS = path.join(ROOT, "commands");
const EVENTS = path.join(ROOT, "events");
const LIB = path.join(ROOT, "lib");

const LANGUAGE_DIR = path.join(ROOT, "language");
const EN_FILE = path.join(LANGUAGE_DIR, "en.js");
const FR_FILE = path.join(LANGUAGE_DIR, "fr.js");
const ES_FILE = path.join(LANGUAGE_DIR, "es.js");

const SOURCE_DIR = path.join(LANGUAGE_DIR, "source");
const DICTIONARY_FILE = path.join(SOURCE_DIR, "dictionary.js");
const COMMAND_FR_FILE = path.join(SOURCE_DIR, "command-fr.js");
const COMMAND_ES_FILE = path.join(SOURCE_DIR, "command-es.js");

function loadModule(file) {
    if (!fs.existsSync(file)) return {};
    return require(file);
}

function getFiles(dir) {
    if (!fs.existsSync(dir)) return [];

    const output = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) output.push(...getFiles(full));
        else if (entry.isFile() && entry.name.endsWith(".js")) output.push(full);
    }
    return output;
}

function sortObject(value) {
    return Object.fromEntries(
        Object.entries(value).sort(([a], [b]) => a.localeCompare(b))
    );
}

function writeModule(file, value) {
    fs.writeFileSync(
        file,
        "module.exports = " + JSON.stringify(sortObject(value), null, 2) + ";\n",
        "utf8"
    );
}

const en = loadModule(EN_FILE);
const fr = loadModule(FR_FILE);
const es = loadModule(ES_FILE);
const dictionary = loadModule(DICTIONARY_FILE);
const commandFr = loadModule(COMMAND_FR_FILE);
const commandEs = loadModule(COMMAND_ES_FILE);

const foundCommands = new Map();
const foundKeys = new Set();
let scanned = 0;

const files = [
    ...getFiles(COMMANDS),
    ...getFiles(EVENTS),
    ...getFiles(LIB)
];

for (const file of files) {
    scanned++;
    const code = fs.readFileSync(file, "utf8");

    try {
        const command = require(file);
        if (file.startsWith(COMMANDS) && command?.name) {
            foundCommands.set(
                command.name,
                command.description || "No description."
            );
        }
    } catch (error) {
        // A source file may depend on runtime configuration. Its translation
        // calls are still scanned below even when it cannot be required here.
    }

    const regex = /t\s*\(\s*(?:[^,]+,\s*)?["'`]([a-zA-Z0-9_.-]+)["'`]\s*\)/g;
    let match;
    while ((match = regex.exec(code)) !== null) {
        foundKeys.add(match[1]);
    }
}

// Keep every runtime translation key available in all three languages.
// Missing translations intentionally fall back to English until translated.
let addedEn = 0;
let addedFr = 0;
let addedEs = 0;

for (const key of foundKeys) {
    if (!Object.prototype.hasOwnProperty.call(en, key)) {
        en[key] = key;
        addedEn++;
    }

    if (!Object.prototype.hasOwnProperty.call(fr, key)) {
        fr[key] = en[key];
        addedFr++;
    }

    if (!Object.prototype.hasOwnProperty.call(es, key)) {
        es[key] = en[key];
        addedEs++;
    }
}

// Command descriptions are stored separately from message translations.
// Preserve existing French and Spanish text; use English until a new
// description receives a proper translation.
let addedCommandFr = 0;
let addedCommandEs = 0;

for (const [name, description] of foundCommands) {
    dictionary[name] = description;

    if (!commandFr[name]) {
        commandFr[name] = description;
        addedCommandFr++;
    }

    if (!commandEs[name]) {
        commandEs[name] = description;
        addedCommandEs++;
    }
}

writeModule(EN_FILE, en);
writeModule(FR_FILE, fr);
writeModule(ES_FILE, es);
writeModule(DICTIONARY_FILE, dictionary);
writeModule(COMMAND_FR_FILE, commandFr);
writeModule(COMMAND_ES_FILE, commandEs);

console.log("\n══════════════════════════════════");
console.log(" NEXORA Three-Language Builder");
console.log("══════════════════════════════════");
console.log(`Source files scanned       : ${scanned}`);
console.log(`Commands found             : ${foundCommands.size}`);
console.log(`Runtime translation keys   : ${foundKeys.size}`);
console.log("");
console.log("Missing runtime translations filled with English fallback:");
console.log(`  English                  : ${addedEn}`);
console.log(`  French                   : ${addedFr}`);
console.log(`  Spanish                  : ${addedEs}`);
console.log("");
console.log("Command descriptions synchronized:");
console.log(`  English dictionary       : ${foundCommands.size}`);
console.log(`  French descriptions     : ${addedCommandFr} added; existing preserved`);
console.log(`  Spanish descriptions    : ${addedCommandEs} added; existing preserved`);
console.log("");
console.log("Updated: en.js, fr.js, es.js, dictionary.js, command-fr.js, command-es.js");
console.log("══════════════════════════════════\n");
