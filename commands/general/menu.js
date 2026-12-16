const path = require("path");
const fs = require("fs");

module.exports = {
    name: "menu",
    category: "general",
    description: "✦ NEXORA • Command Center ✦",
    permission: "public",

    execute: async (sock, msg, args = []) => {
        const { commands } = require("../../handler");
        const settings = require("../../lib/settings");
        const dictionary = require("../../language/source/dictionary");
        const commandFr = require("../../language/source/command-fr");
        const commandEs = require("../../language/source/command-es");
        const { version } = require("../../package.json");

        const jid = msg.key.remoteJid;
        const page = String(args[0] || "").toLowerCase().trim();
        const config = settings.get("global");
        const language = ["en", "fr", "es"].includes(config.language)
            ? config.language
            : "en";
        const botName = config.bot_name || "NEXORA";
        const prefix = ".";
        const userName = msg.pushName || "User";
        const locale = { en: "en-US", fr: "fr-FR", es: "es-ES" }[language];
        const labels = {
            en: {
                hello: "Welcome", date: "Date", uptime: "Uptime",
                commands: "Commands", categories: "Categories",
                version: "Version", directory: "COMMAND DIRECTORY",
                open: "Open a category", hint: "Type the command below",
                notFound: "That category was not found.",
                available: "AVAILABLE CATEGORIES",
                back: "Send .menu to return to the directory.",
                noDescription: "No description available",
                powered: "YOUR WHATSAPP ASSISTANT",
                category: "CATEGORY", count: "commands"
            },
            fr: {
                hello: "Bienvenue", date: "Date", uptime: "Durée",
                commands: "Commandes", categories: "Catégories",
                version: "Version", directory: "RÉPERTOIRE DES COMMANDES",
                open: "Ouvrir une catégorie", hint: "Saisissez la commande ci-dessous",
                notFound: "Cette catégorie est introuvable.",
                available: "CATÉGORIES DISPONIBLES",
                back: "Envoyez .menu pour revenir au répertoire.",
                noDescription: "Aucune description disponible",
                powered: "VOTRE ASSISTANT WHATSAPP",
                category: "CATÉGORIE", count: "commandes"
            },
            es: {
                hello: "Bienvenido", date: "Fecha", uptime: "Tiempo activo",
                commands: "Comandos", categories: "Categorías",
                version: "Versión", directory: "DIRECTORIO DE COMANDOS",
                open: "Abrir una categoría", hint: "Escribe el comando siguiente",
                notFound: "No se encontró esa categoría.",
                available: "CATEGORÍAS DISPONIBLES",
                back: "Escribe .menu para volver al directorio.",
                noDescription: "Descripción no disponible",
                powered: "TU ASISTENTE DE WHATSAPP",
                category: "CATEGORÍA", count: "comandos"
            }
        }[language];

        const menuImage = path.join(__dirname, "../../assets/menu.png");
        const hasMenuImage = fs.existsSync(menuImage);
        const now = new Date();
        const date = now.toLocaleDateString(locale, {
            day: "2-digit", month: "short", year: "numeric"
        });
        const totalSeconds = Math.max(0, Math.floor(
            (Date.now() - (global.START_TIME || Date.now())) / 1000
        ));
        const days = Math.floor(totalSeconds / 86400);
        const hours = Math.floor((totalSeconds % 86400) / 3600);
        const minutes = Math.floor((totalSeconds % 3600) / 60);
        const uptime = days
            ? `${days}d ${hours}h`
            : hours
                ? `${hours}h ${minutes}m`
                : `${minutes}m ${totalSeconds % 60}s`;

        const categoryMeta = {
            admin: ["🛡️", { en: "ADMIN", fr: "ADMIN", es: "ADMIN" }],
            group: ["👥", { en: "GROUP", fr: "GROUPE", es: "GRUPO" }],
            owner: ["♛", { en: "OWNER", fr: "PROPRIÉTAIRE", es: "PROPIETARIO" }],
            fun: ["🎮", { en: "FUN & GAMES", fr: "JEUX & LOISIRS", es: "JUEGOS" }],
            general: ["✦", { en: "GENERAL", fr: "GÉNÉRAL", es: "GENERAL" }],
            info: ["◈", { en: "INFORMATION", fr: "INFORMATIONS", es: "INFORMACIÓN" }],
            tools: ["🧰", { en: "TOOLS", fr: "OUTILS", es: "HERRAMIENTAS" }],
            media: ["🎬", { en: "MEDIA", fr: "MÉDIAS", es: "MULTIMEDIA" }],
            download: ["↓", { en: "DOWNLOADS", fr: "TÉLÉCHARGEMENTS", es: "DESCARGAS" }],
            utility: ["⚙️", { en: "UTILITIES", fr: "UTILITAIRES", es: "UTILIDADES" }],
            search: ["⌕", { en: "SEARCH", fr: "RECHERCHE", es: "BÚSQUEDA" }],
            other: ["◇", { en: "OTHER", fr: "AUTRES", es: "OTROS" }]
        };
        const preferredOrder = [
            "owner", "admin", "group", "general", "tools", "media",
            "download", "fun", "info", "utility", "search", "other"
        ];

        const categories = {};
        for (const [name, command] of commands.entries()) {
            if (name !== command.name) continue;
            const category = typeof command.category === "string"
                ? command.category.toLowerCase()
                : "other";
            if (!categories[category]) categories[category] = [];
            categories[category].push(command);
        }

        for (const list of Object.values(categories)) {
            list.sort((a, b) => a.name.localeCompare(b.name));
        }

        const sortedCategories = Object.keys(categories).sort((a, b) => {
            const ai = preferredOrder.indexOf(a);
            const bi = preferredOrder.indexOf(b);
            if (ai < 0 && bi < 0) return a.localeCompare(b);
            if (ai < 0) return 1;
            if (bi < 0) return -1;
            return ai - bi;
        });
        const totalCommands = Object.values(categories)
            .reduce((sum, list) => sum + list.length, 0);

        const categoryLabel = category =>
            categoryMeta[category]?.[1]?.[language] ||
            category.charAt(0).toUpperCase() + category.slice(1);
        const categoryIcon = category => categoryMeta[category]?.[0] || "◇";
        const getDescription = command => {
            const translated = language === "fr"
                ? commandFr[command.name]
                : language === "es"
                    ? commandEs[command.name]
                    : dictionary[command.name];
            return String(translated || dictionary[command.name] ||
                command.description || labels.noDescription)
                .replaceAll(String.fromCharCode(13), " ")
                .replaceAll(String.fromCharCode(10), " ")
                .trim();
        };

        const sendMenu = async text => {
            if (hasMenuImage) {
                return sock.sendMessage(jid, {
                    image: { url: menuImage },
                    caption: text
                });
            }
            return sock.sendMessage(jid, { text });
        };

        const header = [
            `┏━━━━━━━━━━━━━━━━━━━━━━┓`,
            `┃      ✦ *${botName}* ✦      ┃`,
            `┗━━━━━━━━━━━━━━━━━━━━━━┛`,
            ` ${labels.hello}, *${userName}*`,
            ` ◷ ${date}   •   ⏱ ${uptime}`,
            ` ◈ v${version}   •   ${totalCommands} ${labels.commands.toLowerCase()}`
        ].join("\n");

        if (page && !categories[page]) {
            const available = sortedCategories.map(category =>
                `│ ${categoryIcon(category)} *${categoryLabel(category)}*  ·  ${categories[category].length}`
            ).join("\n");
            return sendMenu(
                `${header}\n\n┌─ *${labels.notFound}*\n│\n└─ *${labels.available}*\n${available}\n\n_Example: ${prefix}menu tools_`
            );
        }

        if (!page) {
            const directory = sortedCategories.map((category, index) => {
                const number = String(index + 1).padStart(2, "0");
                return `│ ${number}  ${categoryIcon(category)}  *${categoryLabel(category)}*\n│      ${categories[category].length} ${labels.count}  ·  ${prefix}menu ${category}`;
            }).join("\n├──────────────────────\n");

            const footer = language === "fr"
                ? "Choisissez une catégorie pour afficher ses commandes."
                : language === "es"
                    ? "Elige una categoría para ver sus comandos."
                    : "Choose a category to view its commands.";
            return sendMenu(
                `${header}\n\n┌─ ✦ *${labels.directory}*\n${directory}\n└──────────────────────\n\n💡 ${footer}\n\n_ ${labels.powered} _`
            );
        }

        const icon = categoryIcon(page);
        const title = categoryLabel(page);
        const list = categories[page].map((command, index) => {
            const number = String(index + 1).padStart(2, "0");
            return `│ ${number}  ` + `*${prefix}${command.name}*\n│      ${getDescription(command)}`;
        }).join("\n├──────────────────────\n");
        const hint = language === "fr"
            ? "Utilisez .menu pour revenir au répertoire."
            : language === "es"
                ? "Usa .menu para volver al directorio."
                : "Use .menu to return to the directory.";

        return sendMenu(
            `${header}\n\n┌─ ${icon} *${title}*  ·  ${categories[page].length} ${labels.count}\n${list}\n└──────────────────────\n\n↩ _${hint}_`
        );
    }
};
