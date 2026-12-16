const path = require("path");
const fs = require("fs");
const os = require("os");
const crypto = require("crypto");
const { t } = require("../../lib/lang");

const SEARCH_COOLDOWN = 30000;
const DOWNLOAD_COOLDOWN = 60000;

const searches = new Map();
const downloads = new Map();
const selections = new Map();

function clean(text) {
    return String(text || "")
        .replace(/<[^>]*>/g, " ")
        .replace(/&amp;/g, "&")
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/\s+/g, " ")
        .trim();
}

async function fetchPage(url) {
    const response = await fetch(url, {
        headers: {
            "User-Agent":
                "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/140 Mobile Safari/537.36",
            "Accept": "text/html,application/xhtml+xml"
        },
        redirect: "follow"
    });

    if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
    }

    return {
        url: response.url,
        text: await response.text()
    };
}

function findApp(searchHtml, searchUrl) {
    const html = String(searchHtml || "")
        .replaceAll("\\/", "/")
        .replace(/&amp;/g, "&");

    const links = html.matchAll(
        /(?:href|data-href|data-url)=["']([^"'<>]+)["']/gi
    );

    for (const match of links) {
        const raw = match[1].trim();

        try {
            const url = new URL(raw, searchUrl);
            const path = decodeURIComponent(url.pathname);

            if (
                !/apkcombo\.com$/i.test(url.hostname) ||
                !/(?:^|\/)com\.[a-zA-Z0-9._-]+(?:\/|$)/i.test(path) ||
                /\/download\//i.test(path)
            ) {
                continue;
            }

            return url.href;
        } catch {}
    }

    // Some search layouts expose the package page as a canonical URL.
    const canonical = html.match(
        /<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["']/i
    );

    if (canonical) {
        try {
            const url = new URL(canonical[1], searchUrl);
            if (/apkcombo\.com$/i.test(url.hostname)) return url.href;
        } catch {}
    }

    return null;
}

function findVersions(html, appUrl) {
    const versions = [];
    const seen = new Set();

    const regex =
        /href=["']([^"']*\/download\/(?:phone|tablet|tv)-([0-9]+(?:\.[0-9]+)+)-apk)["']/gi;

    let match;

    while ((match = regex.exec(html)) !== null) {
        const url = new URL(match[1], appUrl).href;
        const version = match[2];

        if (seen.has(version)) continue;

        seen.add(version);

        versions.push({
            version,
            url
        });

        if (versions.length >= 10) break;
    }

    return versions;
}

function findDirectDownload(html) {
    const match = html.match(/\/r2\?u=([^"'<>]+)/i);

    if (!match) {
        return null;
    }

    try {
        const decoded = decodeURIComponent(match[1]);

        if (!/^https?:\/\//i.test(decoded)) {
            return null;
        }

        return decoded;
    } catch {
        return null;
    }
}

function normalizeAppName(value) {
    return String(value || "")
        .normalize("NFKD")
        .replace(/[\\u0300-\\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, " ")
        .trim()
        .replace(/\\s+/g, " ");
}

function isRelevantApp(query, appName, packageName = "") {
    const wanted = normalizeAppName(query).split(" ").filter(Boolean);
    const name = normalizeAppName(appName);
    const pkg = normalizeAppName(packageName);
    if (!wanted.length || !name) return false;

    // Require every query word in the app name or package identifier.
    return wanted.every(term =>
        (` ${name} `).includes(` ${term} `) ||
        (` ${pkg} `).includes(` ${term} `)
    );
}

function validArchive(buffer) {
    return (
        buffer.length > 10000 &&
        buffer[0] === 0x50 &&
        buffer[1] === 0x4b
    );
}

function formatSize(bytes) {
    if (bytes < 1024 * 1024) {
        return `${Math.round(bytes / 1024)} KB`;
    }

    return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function tr(jid, key, replacements = {}) {
    let text = t(jid, key);

    for (const [name, value] of Object.entries(replacements)) {
        text = text.replace(
            new RegExp(`\\{${name}\\}`, "g"),
            String(value)
        );
    }

    return text;
}

module.exports = {
    name: "apk",
    aliases: ["app"],
    category: "tools",
    permission: "sudo",
    description: "Search and download Android app versions",
    usage: ".apk <app name> | .apk <number>",

    execute: async (sock, msg, args) => {

        const jid = msg.key?.remoteJid;

        if (!jid) return;

        const input = args.join(" ").trim();

        if (!input) {
            await sock.sendMessage(jid, {
                text: tr(jid, "tools.apk_help")
            });
            return;
        }

        const now = Date.now();

        /*
         * VERSION SELECTION
         */
        if (/^\d+$/.test(input)) {
            const index = Number(input) - 1;
            const selection = selections.get(jid);

            if (!selection || !selection.versions[index]) {
                await sock.sendMessage(jid, {
                    text: tr(jid, "tools.apk_no_selection")
                });
                return;
            }

            const lastDownload = downloads.get(jid) || 0;

            if (now - lastDownload < DOWNLOAD_COOLDOWN) {
                const remaining = Math.ceil(
                    (DOWNLOAD_COOLDOWN - (now - lastDownload)) / 1000
                );

                await sock.sendMessage(jid, {
                    text: tr(jid, "tools.apk_download_wait", {
                        seconds: remaining
                    })
                });

                return;
            }

            downloads.set(jid, now);

            const selected = selection.versions[index];

            await sock.sendMessage(jid, {
                text: tr(jid, "tools.apk_preparing", {
                    name: selection.name,
                    version: selected.version
                })
            });

            let tempFile = null;

            try {
                let directUrl = selected.directUrl;

                if (!directUrl) {
                    const page = await fetchPage(selected.url);
                    directUrl = findDirectDownload(page.text);
                }

                if (!directUrl) {
                    throw new Error("Direct APK/XAPK URL not found");
                }

                const response = await fetch(directUrl, {
                    headers: {
                        "User-Agent": "Mozilla/5.0 (Android) AppleWebKit/537.36 Chrome/140 Mobile Safari/537.36",
                        "Accept": "*/*"
                    },
                    redirect: "follow"
                });

                if (!response.ok) {
                    throw new Error(`Download HTTP ${response.status}`);
                }

                const buffer = Buffer.from(
                    await response.arrayBuffer()
                );

                if (!validArchive(buffer)) {
                    throw new Error(
                        "Downloaded file is not a valid APK/XAPK archive"
                    );
                }

                const extension = /\.apk(?:$|[?#])/i.test(directUrl) ? "apk" : "xapk";
                const mimeType = extension === "apk"
                    ? "application/vnd.android.package-archive"
                    : "application/x-xapk";

                tempFile = path.join(
                    os.tmpdir(),
                    `nexora-${crypto.randomBytes(8).toString("hex")}.${extension}`
                );

                fs.writeFileSync(tempFile, buffer);

                await sock.sendMessage(jid, {
                    document: {
                        url: tempFile
                    },
                    mimetype: mimeType,
                    fileName:
                        `${selection.name.replace(/[^a-z0-9._-]/gi, "_")}_` +
                        `${selected.version}.${extension}`,
                    caption: tr(jid, "tools.apk_caption", {
                        name: selection.name,
                        version: selected.version,
                        size: formatSize(buffer.length)
                    })
                });

            } catch (error) {
                await sock.sendMessage(jid, {
                    text: tr(jid, "tools.apk_download_failed", {
                        name: selection.name,
                        version: selected.version,
                        reason: error.message
                    })
                });

            } finally {
                if (tempFile) {
                    try {
                        fs.unlinkSync(tempFile);
                    } catch {}
                }
            }

            return;
        }

        /*
         * SEARCH
         */
        const lastSearch = searches.get(jid) || 0;

        if (now - lastSearch < SEARCH_COOLDOWN) {
            const remaining = Math.ceil(
                (SEARCH_COOLDOWN - (now - lastSearch)) / 1000
            );

            await sock.sendMessage(jid, {
                text: tr(jid, "tools.apk_search_wait", {
                    seconds: remaining
                })
            });

            return;
        }

        searches.set(jid, now);

        await sock.sendMessage(jid, {
            text: tr(jid, "tools.apk_searching", {
                query: input
            })
        });

        try {
            const searchUrls = [
                `https://apkcombo.com/search/${encodeURIComponent(input)}/`,
                `https://apkcombo.com/search/?q=${encodeURIComponent(input)}`
            ];

            let appUrl = null;
            let searchError = null;

            for (const searchUrl of searchUrls) {
                try {
                    const search = await fetchPage(searchUrl);
                    appUrl = findApp(search.text, search.url || searchUrl);
                    if (appUrl) break;
                } catch (error) {
                    searchError = error;
                }
            }

            let name = input;
            let versions = [];
            let provider = "APKCombo";

            if (appUrl) {
                const appPage = await fetchPage(appUrl);
                const title = appPage.text.match(
                    /<title[^>]*>([\\s\\S]*?)<\\/title>/i
                );
                const candidateName = title
                    ? clean(title[1]).replace(/\\s*[-|].*$/, "").trim()
                    : "";

                // Validate the page title before accepting APKCombo's first link.
                if (candidateName && isRelevantApp(input, candidateName)) {
                    name = candidateName;
                    versions = findVersions(appPage.text, appUrl);
                }
            }

            // APKCombo can block automated requests; use Aptoide only when
            // its app name/package actually matches the requested app.
            if (!versions.length) {
                try {
                    const apiUrl = `https://ws75.aptoide.com/api/7/apps/search?query=${encodeURIComponent(input)}&limit=10`;
                    const response = await fetch(apiUrl, {
                        headers: {
                            "User-Agent": "Nexora WhatsApp Bot/1.0",
                            "Accept": "application/json"
                        },
                        signal: AbortSignal.timeout(15000)
                    });

                    if (!response.ok) {
                        throw new Error(`Aptoide HTTP ${response.status}`);
                    }

                    const json = await response.json();
                    const apps = json?.datalist?.list || [];
                    const matchingApps = apps
                        .filter(app => isRelevantApp(input, app?.name, app?.package))
                        .filter(app => app?.file?.path && app?.file?.vername)
                        .sort((a, b) => {
                            const queryName = normalizeAppName(input);
                            return Number(normalizeAppName(b.name) === queryName) -
                                Number(normalizeAppName(a.name) === queryName);
                        });

                    // Keep versions tied to one app; never mix unrelated results.
                    const selectedApp = matchingApps[0];
                    if (selectedApp) {
                        const downloadUrl = new URL(selectedApp.file.path);
                        if (downloadUrl.protocol !== "https:") {
                            throw new Error("Aptoide returned an insecure download URL");
                        }

                        name = clean(selectedApp.name || input);
                        provider = "Aptoide";
                        versions = [{
                            version: String(selectedApp.file.vername),
                            directUrl: downloadUrl.href,
                            package: selectedApp.package || ""
                        }];
                    }
                } catch (fallbackError) {
                    throw new Error(
                        `APKCombo search failed: ${searchError?.message || "No verified matching app page"}; ` +
                        `Aptoide fallback failed: ${fallbackError.message}`
                    );
                }
            }

            if (!versions.length) {
                throw new Error(
                    `No reliable app-name match found for "${input}". Unrelated apps were filtered out.`
                );
            }

            selections.set(jid, {
                name,
                appUrl: null,
                provider,
                versions,
                createdAt: now
            });

            const lines = [
                tr(jid, "tools.apk_title", {
                    name
                }),
                "",
                tr(jid, "tools.apk_available_versions"),
                ""
            ];

            versions.forEach((item, index) => {
                lines.push(
                    `${index + 1}. ${item.version}`
                );
            });

            lines.push(
                "",
                tr(jid, "tools.apk_reply_with"),
                ".apk 1"
            );

            await sock.sendMessage(jid, {
                text: lines.join("\n")
            });

        } catch (error) {
            console.error("[APK] Search failed:", error);
            await sock.sendMessage(jid, {
                text:
                    tr(jid, "tools.apk_not_found", { query: input }) +
                    `\n\nDetails: ${String(error.message || "Unknown search error").slice(0, 180)}`
            });
        }
    }
};
