<!-- NEXORA README -->
<div align="center">

# NEXORA

### A modular WhatsApp bot built for useful commands, group tools, and media workflows.

Build on a flexible command system, extend it with plugins, and configure the bot around the way you use WhatsApp.

<p>
  <a href="https://github.com/whisperergenzy/nexora/actions/workflows/quality.yml"><img src="https://github.com/whisperergenzy/nexora/actions/workflows/quality.yml/badge.svg?branch=main" alt="Quality checks"></a>
  <a href="https://github.com/whisperergenzy/nexora"><img src="https://img.shields.io/badge/JavaScript-Node.js-yellow?logo=javascript" alt="JavaScript and Node.js"></a>
  <a href="https://github.com/whisperergenzy/nexora"><img src="https://img.shields.io/badge/WhatsApp-Baileys-25D366?logo=whatsapp&logoColor=white" alt="WhatsApp Baileys"></a>
  <a href="https://github.com/whisperergenzy/nexora/stargazers"><img src="https://img.shields.io/github/stars/whisperergenzy/nexora?style=flat" alt="GitHub stars"></a>
  <a href="https://github.com/whisperergenzy/nexora/network/members"><img src="https://img.shields.io/github/forks/whisperergenzy/nexora?style=flat" alt="GitHub forks"></a>
</p>

[Features](#-features) · [Installation](#-getting-started) · [Configuration](#-configuration) · [Commands](#-command-system) · [Languages](#-languages) · [Contributing](#-contributing)

</div>

---

## ✦ About

**NEXORA** is an open-source, Node.js WhatsApp bot built around the [Baileys](https://github.com/WhiskeySockets/Baileys) WhatsApp Web library. Its modular structure separates commands, events, reusable helpers, language resources, and optional extensions.

The project is under active development. The repository includes automated checks, but a passing CI run does not replace testing against a live WhatsApp account or external APIs.

## ◈ Repository status

| Item | Current state |
| --- | --- |
| Branch | `main` |
| Runtime | Node.js / CommonJS, with WhatsApp Web powered by Baileys |
| Command modules | 128 JavaScript command files across admin, fun, general, group, info, media, owner, and tools |
| Languages | English, French, and Spanish |
| Tests | Node.js test runner with focused suites for core behavior, moderation, language building, and private-chat features |
| CI | GitHub Actions on Node.js 22 for `main`, `fixes/**`, pull requests, and manual runs |

Recent additions include private-chat greeting automation, an AI receptionist mode, unanswered private-chat triage, more reliable WhatsApp status saving, and improved APK search fallbacks.

## ◈ Features

| Area | What it provides |
| --- | --- |
| Command system | Dynamically loaded commands, aliases, categories, and permission checks |
| Group tools | Moderation utilities, anti-link and anti-spam controls, warnings, and mute tools |
| Owner controls | Owner and sudo permissions, settings, and bot-management commands |
| User utilities | AFK, activity, status, read, and presence-related helpers |
| Media tools | Media downloads and image, sticker, and Lottie processing |
| Private chat automation | Automatic greetings, owner-only AI replies, unread-chat triage, and status saving |
| Extensibility | Event handlers and optional plugin commands |
| Localization | English, French, and Spanish language resources |
| Integrations | Optional AI, translation, and Telegram-related functionality |
| Runtime data | JSON-backed settings and application data |

Feature availability can depend on configuration, API credentials, system tools, and the connected WhatsApp session.

## ◈ Preview

<div align="center">
  <img src="assets/menu.png" alt="NEXORA WhatsApp bot menu preview" width="720">
  <p><em>NEXORA command menu artwork</em></p>
</div>

## ◈ Getting started

### Requirements

- Node.js 20 or newer
- npm
- Git
- A WhatsApp account for pairing
- Internet access
- FFmpeg and `yt-dlp` for media workflows

Python 3 and the dependencies in `requirements.txt` are optional for Telegram or other Python integrations.

### Install

```bash
git clone https://github.com/whisperergenzy/nexora.git
cd nexora
npm ci
npm run check
```

`npm run check` verifies Node.js, FFmpeg, `yt-dlp`, and optional Python availability. `npm run setup` can also help prepare media and Telegram dependencies, depending on the platform.

### Check and start

```bash
npm run check
npm test
npm run validate
npm start
```

The main application entry point is `index.js`. The first run uses the setup data described below to request a WhatsApp pairing code.

## ◈ First-time WhatsApp setup

Create `database/setup.json` with the phone number you want to pair:

```json
{
  "phone": "2376XXXXXXXX"
}
```

Use the full international number with digits only (country code included). Keep this file private. Then start the bot:

```bash
npm start
```

Follow the pairing instructions printed by the application. Do not share pairing codes, session files, or authentication data.

## ◈ Configuration

Core defaults are defined in `config.js`:

| Setting | Purpose |
| --- | --- |
| `BOT_NAME` | Bot display name (can use the saved global setting) |
| `PREFIX` | Command prefix; currently `.` |
| `CREATOR` | Creator label |
| `TIMEZONE` | Default timezone |

Example commands:

```text
.menu
.help
.ping
.setgreet <message>
.unreplied
.assistant on
```

### API keys and environment variables

Keep API credentials in a local `.env` file or configure supported values through the owner-only `.env` command in WhatsApp.

Examples of supported command patterns:

```text
.env status
.env set KEY VALUE
.env remove KEY
.env guide JAMENDO_CLIENT_ID
```

The exact keys required depend on the integrations you intend to use. Never commit real credentials or replace example values with live secrets in this README.

### Making `.vv` work (view-once media)

`.vv` resends a view-once photo or video: reply to it with `.vv`. It only works if the bot is paired as an **Android** linked device.

**Why:** since November 2026 WhatsApp no longer sends the content of view-once messages to "web"-type linked devices, which is what Baileys uses by default. The bot receives an empty message, so there is nothing to download or decrypt (see Baileys issue [#2930](https://github.com/WhiskeySockets/Baileys/issues/2930)). Replying `.vv` to the quoted copy does not help either, because WhatsApp removes the media key from quotes. An Android-type companion still receives the real media.

**Setup:**

1. Add this line to `.env` (the `.env` command only manages API keys, so add it by hand):

   ```text
   WA_BROWSER=android
   ```

2. Stop the bot, delete the `session/` folder and start it again. The device type is sent to WhatsApp only when the number is paired, so changing `WA_BROWSER` does nothing on an existing session.
3. Pair again with the new code. The startup log should show `[BROWSER] Device identity: Android (WA_BROWSER=android)`.
4. Send `.vv on` so view-once photos and videos are downloaded the moment they arrive.

**`.vv on` / `.vv off`:** with `on`, each view-once is kept on disk for 24 hours (at most 50 files, private, not committed to Git), so `.vv` still works after you or the bot's account have opened the media, and after a restart. `.vv off` stops saving and deletes the saved files. `.vv` then relies on the in-memory cache, which is lost on restart. `.vv status` shows the current state.

**Limits and risks:**

- Without `WA_BROWSER=android`, `.vv` answers that WhatsApp did not deliver the media.
- Presenting the bot as an Android device is an unofficial workaround. WhatsApp can close it at any time (see Baileys issue [#3117](https://github.com/WhiskeySockets/Baileys/issues/3117)), and it is reportedly rejected for WhatsApp Business accounts. Try it on a spare number first, since re-pairing signs the bot out.
- Only view-once media received after pairing can be retrieved.
- Saving stores other people's media on your server. It is off until you send `.vv on`; turn it off if you do not want that.

## ◈ Command system

Commands are organized under `commands/` by category:

- `admin/` — administrative utilities
- `fun/` — entertainment commands
- `general/` — general-purpose commands
- `group/` — group-management tools
- `info/` — information and status commands
- `media/` — media-related commands
- `owner/` — owner-only controls
- `tools/` — additional utilities

The command handler loads command modules dynamically. Individual commands define their own metadata and permission requirements; consult the command source for exact usage and access rules.

## ◈ Languages

NEXORA currently includes three language resources:

- 🇬🇧 English — `language/en.js`
- 🇫🇷 French — `language/fr.js`
- 🇪🇸 Spanish — `language/es.js`

The language helper is in `lib/lang.js`. The language build utility is `tools/build-language.js`.

After editing language resources or translation-related source, run:

```bash
npm run translate
```

Review the resulting changes before committing them. The builder is also exposed through `npm run build`.

## ◈ Project structure

```text
nexora/
├── assets/       Images and static bot assets
├── commands/     Command modules grouped by category
├── core/         Core functionality
├── events/       WhatsApp event modules
├── language/     English, French, and Spanish resources
├── lib/          Shared helpers and runtime services
├── media/        Media resources
├── plugins/      Optional extensions, when present
├── scripts/      Setup, validation, and maintenance scripts
├── test/         Automated tests
├── tools/        Development and language build tools
├── config.js     Core configuration
├── handler.js    Command loading and execution
├── eventHandler.js
├── index.js      Application entry point
├── package.json  Dependencies and npm scripts
└── package-lock.json
```

## ◈ Useful npm scripts

| Command | Description |
| --- | --- |
| `npm start` | Start NEXORA |
| `npm run setup` | Run the setup helper |
| `npm run check` | Check project dependencies |
| `npm run translate` | Build language resources |
| `npm run build` | Run the language build process |
| `npm test` | Run the Node.js test suite |
| `npm run validate` | Validate JavaScript source syntax |

## ◈ Development and quality checks

Before submitting a change, run:

```bash
npm ci
npm test
npm run validate
npm run check
```

GitHub Actions runs the configured quality workflow on pushes to `main` and `fixes/**`, pull requests, and manual dispatches. Check the [Actions page](https://github.com/whisperergenzy/nexora/actions) for the latest result.

Automated checks cover only the configured test and validation steps. Live WhatsApp connectivity, pairing, media providers, and external integrations still need runtime verification.

## ◈ Security

Do not commit or share:

- `session/` or WhatsApp authentication state
- `.env` files or API keys
- Private runtime data under `database/`
- Owner, sudo, mute, or other private user data
- Pairing codes and access credentials

Review staged changes before pushing:

```bash
git status
git diff --cached
```

If a credential is exposed, rotate it. Removing it from the latest commit does not erase it from Git history.

## ◈ Troubleshooting

<details>
<summary><strong>The bot does not start</strong></summary>

Reinstall dependencies and run the checks:

```bash
npm ci
npm run check
npm run validate
node --check index.js
npm start
```
</details>

<details>
<summary><strong>No pairing code appears</strong></summary>

Check that `database/setup.json` exists and contains a valid international phone number using digits only. Restart the application and review its startup output.
</details>

<details>
<summary><strong>The WhatsApp session disconnects</strong></summary>

Check the connection logs and WhatsApp account status. Re-pairing may be required. Back up and protect existing session data before changing or removing it.
</details>

<details>
<summary><strong><code>.vv</code> says the view-once media cannot be retrieved</strong></summary>

WhatsApp is not delivering view-once content to this device. Check the console: `Empty message received` means the bot is paired as a web device. Follow [Making `.vv` work](#making-vv-work-view-once-media): set `WA_BROWSER=android`, delete `session/` and pair again. If `Saw view-once … mediaKey: yes` appears but `.vv` still fails, send `.vv on` first so new media is saved on arrival.
</details>

<details>
<summary><strong>Translation updates do not appear</strong></summary>

Run `npm run translate`, inspect the generated language-file changes, then restart NEXORA.
</details>

## ◈ Contributing

Contributions and focused bug reports are welcome.

1. Fork the repository.
2. Create a branch for your change.
3. Keep the change focused and follow the existing project structure.
4. Run the relevant tests and validation commands.
5. Do not include secrets, session data, or unintended runtime database changes.
6. Update documentation when setup or behavior changes.
7. Open a pull request with a clear summary.

## ◈ Community and project links

- **Source code:** [GitHub repository](https://github.com/whisperergenzy/nexora)
- **Issues:** [Report a bug or request a feature](https://github.com/whisperergenzy/nexora/issues)
- **Actions:** [Build and quality checks](https://github.com/whisperergenzy/nexora/actions)
- **WhatsApp channel:** [Follow NEXORA updates](https://whatsapp.com/channel/0029VbCmque7Noa0J2BLR82e)
- **Maintainer:** [NEXORA project](https://github.com/whisperergenzy/nexora)

## License

No license file is currently included in this repository. Until a license is added, the repository does not grant the usual open-source permissions for reuse, modification, or redistribution.

---

<div align="center">

**NEXORA** · Modular by design. Built for WhatsApp.

<sub>Maintained by the NEXORA project</sub>

</div>
