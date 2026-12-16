const fs = require("node:fs");
const path = require("node:path");
const TEMPLATE = String.fromCharCode(96);
function listJavaScriptFiles(directory) {
    if (!fs.existsSync(directory)) return [];
    const files = [];
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
        const fullPath = path.join(directory, entry.name);
        if (entry.isDirectory()) files.push(...listJavaScriptFiles(fullPath));
        else if (entry.isFile() && entry.name.endsWith(".js")) files.push(fullPath);
    }
    return files.sort();
}
function tokenize(source) {
    const tokens = [];
    let i = 0;
    while (i < source.length) {
        const char = source[i];
        if (/\s/.test(char)) { i++; continue; }
        if (char === "/" && source[i + 1] === "/") {
            i += 2; while (i < source.length && source[i] !== "\n") i++; continue;
        }
        if (char === "/" && source[i + 1] === "*") {
            const end = source.indexOf("*/", i + 2); i = end === -1 ? source.length : end + 2; continue;
        }
        if (char === "'" || char === '"' || char === TEMPLATE) {
            const quote = char, start = i++;
            let value = "", closed = false, interpolated = false;
            while (i < source.length) {
                const current = source[i++];
                if (current === "\\") {
                    if (i < source.length) {
                        const escaped = source[i++];
                        const escapes = { n: "\n", r: "\r", t: "\t", b: "\b", f: "\f" };
                        value += Object.prototype.hasOwnProperty.call(escapes, escaped) ? escapes[escaped] : escaped;
                    }
                    continue;
                }
                if (current === quote) { closed = true; break; }
                if (quote === TEMPLATE && current === "$" && source[i] === "{") interpolated = true;
                value += current;
            }
            if (!closed) throw new SyntaxError("Unterminated string literal at offset " + start);
            tokens.push({ type: "string", value, static: !interpolated, start }); continue;
        }
        if (/[A-Za-z_$]/.test(char)) {
            const start = i++; while (i < source.length && /[A-Za-z0-9_$]/.test(source[i])) i++;
            tokens.push({ type: "identifier", value: source.slice(start, i), start }); continue;
        }
        tokens.push({ type: "punctuation", value: char, start: i }); i++;
    }
    return tokens;
}
function getTranslationKeys(source) {
    const tokens = tokenize(source), keys = new Set();
    for (let i = 0; i < tokens.length - 2; i++) {
        if (tokens[i].type !== "identifier" || tokens[i].value !== "t" ||
            tokens[i + 1].value !== "(" || tokens[i - 1]?.value === ".") continue;
        const args = []; let current = [], depth = 0, closed = false;
        for (let j = i + 2; j < tokens.length; j++) {
            const value = tokens[j].value;
            if (value === "(" || value === "[" || value === "{") depth++;
            if (value === ")" && depth === 0) { args.push(current); closed = true; break; }
            if (value === ")" || value === "]" || value === "}") depth--;
            if (value === "," && depth === 0) { args.push(current); current = []; }
            else current.push(tokens[j]);
        }
        if (!closed) continue;
        const candidate = args.length > 1 ? args[1] : args[0];
        if (candidate?.length === 1 && candidate[0].type === "string" &&
            candidate[0].static && /^[A-Za-z0-9_.-]+$/.test(candidate[0].value)) keys.add(candidate[0].value);
    }
    return keys;
}
function readStaticProperty(tokens, property) {
    for (let i = 0; i < tokens.length - 2; i++) {
        if (tokens[i].type === "identifier" && tokens[i].value === property &&
            tokens[i + 1].value === ":" && tokens[i + 2].type === "string" &&
            tokens[i + 2].static) return tokens[i + 2].value;
    }
    return undefined;
}
function readDataModule(file) {
    if (!fs.existsSync(file)) return {};
    delete require.cache[require.resolve(file)];
    const value = require(file);
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError("Expected an object export in " + file);
    return { ...value };
}
function writeDataModule(file, value) {
    const sorted = Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)));
    const temporary = file + ".tmp";
    fs.writeFileSync(temporary, "module.exports = " + JSON.stringify(sorted, null, 2) + ";\n", "utf8");
    fs.renameSync(temporary, file);
    // Tests and long-running tooling may read a generated module again in
    // the same process. Drop the stale export after replacing its contents.
    try { delete require.cache[require.resolve(file)]; } catch {}
}
function buildLanguage(root = path.join(__dirname, "..")) {
    const commandsDir = path.join(root, "commands"), languageDir = path.join(root, "language");
    const sourceDir = path.join(languageDir, "source");
    const directories = ["commands", "events", "lib"].map(name => path.join(root, name));
    const files = [...new Set(directories.flatMap(listJavaScriptFiles))].sort();
    const languages = {
        en: readDataModule(path.join(languageDir, "en.js")),
        fr: readDataModule(path.join(languageDir, "fr.js")),
        es: readDataModule(path.join(languageDir, "es.js"))
    };
    const dictionary = readDataModule(path.join(sourceDir, "dictionary.js"));
    const commandFr = readDataModule(path.join(sourceDir, "command-fr.js"));
    const commandEs = readDataModule(path.join(sourceDir, "command-es.js"));
    const translationKeys = new Set(), commands = new Map();
    for (const file of files) {
        const source = fs.readFileSync(file, "utf8");
        for (const key of getTranslationKeys(source)) translationKeys.add(key);
        const relative = path.relative(commandsDir, file);
        if (relative.startsWith("..") || path.isAbsolute(relative)) continue;
        const tokens = tokenize(source), name = readStaticProperty(tokens, "name");
        if (!name) continue;
        const description = readStaticProperty(tokens, "description");
        commands.set(name, description || dictionary[name] || "No description.");
    }
    const added = { en: 0, fr: 0, es: 0 };
    for (const key of translationKeys) {
        if (!Object.prototype.hasOwnProperty.call(languages.en, key)) { languages.en[key] = key; added.en++; }
        for (const language of ["fr", "es"]) {
            if (!Object.prototype.hasOwnProperty.call(languages[language], key)) {
                languages[language][key] = languages.en[key]; added[language]++;
            }
        }
    }
    const addedCommands = { fr: 0, es: 0 };
    for (const [name, description] of commands) {
        dictionary[name] = description;
        if (!commandFr[name]) { commandFr[name] = description; addedCommands.fr++; }
        if (!commandEs[name]) { commandEs[name] = description; addedCommands.es++; }
    }
    fs.mkdirSync(sourceDir, { recursive: true });
    for (const [language, values] of Object.entries(languages)) writeDataModule(path.join(languageDir, language + ".js"), values);
    writeDataModule(path.join(sourceDir, "dictionary.js"), dictionary);
    writeDataModule(path.join(sourceDir, "command-fr.js"), commandFr);
    writeDataModule(path.join(sourceDir, "command-es.js"), commandEs);
    const report = { sourceFilesScanned: files.length, commandsFound: commands.size,
        translationKeysFound: translationKeys.size, translationsAdded: added, commandDescriptionsAdded: addedCommands };
    console.log("NEXORA language build complete\n" + JSON.stringify(report, null, 2));
    return report;
}
if (require.main === module) buildLanguage();
module.exports = { buildLanguage, getTranslationKeys, tokenize };
