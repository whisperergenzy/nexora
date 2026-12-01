# ✦ NEXORA

[![JavaScript](https://img.shields.io/badge/JavaScript-primary-f7df1e)](https://github.com/whisperergenzy/nexora)
[![Public](https://img.shields.io/badge/repository-public-brightgreen)](https://github.com/whisperergenzy/nexora)

NEXORA is a modular WhatsApp bot built with Node.js and the Baileys ecosystem. It includes dynamic command loading, event handlers, plugins, localization, moderation tools, media utilities, and JSON-based runtime storage, with optional Telegram functionality.

## Project status

**Status: Active development — maintenance improvements merged; runtime verification and dependency review remain.**

The default branch is `main`. The maintenance and robustness work from [PR #4](https://github.com/whisperergenzy/nexora/pull/4) has been merged.

### Completed recently

- Hardened dynamic command loading and authorization checks.
- Added recovery handling for corrupted settings.
- Improved cache limits and event-listener lifecycle handling.
- Added credential redaction and tighter persisted log/environment file permissions.
- Added tests, JavaScript source validation, and CI quality workflow.
- Added a reproducible npm lockfile and lockfile-based CI installation.
- Activated graceful shutdown handling for SIGINT/SIGTERM, including scheduler cleanup and a fallback exit.
- CI passed for the maintenance changes, including tests and source validation.

### Remaining review / verification

- [ ] Review the npm audit report and address vulnerabilities carefully (no force-upgrade sweep).
- [ ] Review npm dependency install scripts and approval policy.
- [ ] Verify WhatsApp reconnect behavior in a live runtime.
- [ ] Continue runtime smoke testing across core commands and optional integrations.

These items are review and runtime tasks; passing CI does not confirm a live WhatsApp session or every feature/integration works in production.

## Repository snapshot

- **Repository:** [whisperergenzy/nexora](https://github.com/whisperergenzy/nexora)
- **Visibility:** Public
- **Default branch:** `main`
- **Primary language:** JavaScript
- **Runtime:** Node.js
- **Open issues:** 0 (snapshot)
- **License:** No license file currently included
- **Deployment:** No production deployment/hosting is documented or configured here

## Features

- Dynamic command and plugin loading
- Event-driven WhatsApp message handling
- Group moderation and permission checks
- Public and private operating modes
- Per-command cooldowns and interactive sessions
- AFK, activity, seen, and read-status utilities
- Anti-link, anti-spam, mute, and warning tools
- English and French localization
- WhatsApp and optional Telegram integration
- Media downloading and image, sticker, and Lottie processing
- JSON-based runtime configuration and storage

## Requirements

- Node.js 20 or newer
- npm
- A WhatsApp account
- Internet access
- Git (recommended)

Optional integrations may require API credentials or additional system dependencies.

## Installation

```bash
git clone https://github.com/whisperergenzy/nexora.git
cd nexora
npm ci
npm run check
npm test
npm run validate
npm start
```

The main entry point is `index.js`. `npm ci` installs dependencies from the committed lockfile.

## First-time setup

Create the setup data used for pairing:

```json
{
  "phone": "2376XXXXXXXX"
}
```

Store this value in `database/setup.json`, then run:

```bash
npm start
```

Use the international format for the WhatsApp number you intend to pair. Follow the pairing instructions printed by the application.

## Configuration

Core settings are defined in `config.js`, including:

- `BOT_NAME`
- `PREFIX`
- `CREATOR`
- `TIMEZONE`

The default command prefix is `.`:

```text
.menu
.help
.command=argument
```

For environment-based integrations, create a local `.env` file and keep credentials private. Example variable names:

```text
NEWS_API_KEY=your_key_here
TMDB_API_KEY=your_key_here
GROO_API_KEY=your_key_here
```

You can also configure integrations from WhatsApp using the owner-only `.env` command: `.env set KEY VALUE`, `.env status`, `.env remove KEY`, and `.env guide JAMENDO_CLIENT_ID`. Jamendo requires a developer Client ID. Never commit real API keys or authentication credentials.

## Project structure

```text
nexora/
├── assets/             Static assets and bot resources
├── commands/           Dynamically loaded commands
├── core/               Core bot functionality
├── events/             WhatsApp event modules
├── language/           English and French resources
├── lib/                Reusable helpers and settings
├── media/              Media-related resources
├── plugins/            Optional extensions
├── scripts/             Setup and maintenance scripts
├── tools/               Build and development utilities
├── config.js            Core configuration
├── eventHandler.js      Event loading and dispatch
├── handler.js           Command loading and execution
├── index.js             Main application entry point
├── package.json         Dependencies and npm scripts
├── package-lock.json    Locked dependency tree
├── start.sh             Startup helper
├── telegram_config.py   Telegram API configuration template
└── requirements.txt     Python dependencies
```

## Command system

Commands live under `commands/` and are loaded dynamically. Command files may declare:

- Name and aliases
- Description and category
- Required permission level
- Usage and minimum arguments
- Cooldown
- An `execute()` function

Commands are organized by category, including admin, fun, general, group, info, owner, tools, and media modules. The `.music <song title and artist>` command attempts full-track downloads from multiple catalogs (Audius, Jamendo (when its Client ID is configured), then Internet Archive for openly licensed/public-domain items). YouTube is used only as a search fallback, not as an audio-ripping source.

## Permission hierarchy

```text
Creator
  ↓
Owner
  ↓
Sudo
  ↓
Admin
  ↓
Public
```

Each command defines its required permission level. Public and private bot modes can further restrict command access.

## Localization

Language resources are maintained under `language/`. Regenerate generated language files after changing translations:

```bash
npm run translate
```

The `npm run build` command runs the same language build process.

## npm scripts

| Command | Purpose |
|---------|---------|
| `npm start` | Start NEXORA |
| `npm run setup` | Run the setup script |
| `npm run check` | Check project dependencies |
| `npm run translate` | Build or regenerate language files |
| `npm run build` | Run the language build process |
| `npm test` | Run Node.js test suite |
| `npm run validate` | Validate JavaScript source syntax |

## Main dependencies

- **Baileys** — WhatsApp multi-device communication
- **Axios** — HTTP requests
- **dotenv** — environment configuration
- **OpenAI** — optional AI functionality
- **Google Translate** — translation functionality
- **Sharp and Jimp** — image processing
- **node-edge-tts** — text-to-speech
- **QRCode** — QR utilities
- **Pino** — logging
- **BTCH Downloader / TTDL** — media utilities

See `package.json` for the authoritative dependency list.

## Security and privacy

Keep the following private:

- `session/` and WhatsApp authentication state
- `.env` and API credentials
- Telegram API credentials
- Runtime database values
- Private owner, sudo, mute, and activity data

Do not commit authentication files or secrets. Review changes before publishing:

```bash
git status
git diff
```

If a secret was committed, deleting it from the latest revision does not remove it from Git history; rotate the exposed credential.

## Development and verification

Run the following checks before submitting changes:

```bash
npm ci
npm test
npm run validate
npm run check
```

The repository CI quality workflow runs checks for configured branches and pull requests. CI passing is a useful baseline, but live WhatsApp connectivity and behavior of external integrations still need runtime verification.

Runtime JSON files under `database/` may change while the bot is running. Do not commit them unless changes are intentional.

## Troubleshooting

### The bot does not start

```bash
npm ci
npm run check
npm run validate
npm start
```

For a specific syntax error:

```bash
node --check index.js
```

### No pairing code appears

Verify `database/setup.json`, make sure the phone number uses international format, and restart with `npm start`.

### The bot logs out

WhatsApp authentication may need to be restored. Re-pairing may require removing or replacing existing session state. Back up and protect that state before making changes.

### Translation changes do not appear

```bash
npm run translate
```

Restart the bot and verify the generated language files.

## Contributing

1. Fork the repository.
2. Create a focused feature or fix branch.
3. Test the affected functionality.
4. Run the syntax, test, and dependency checks.
5. Keep secrets and runtime data out of commits.
6. Update this README when behavior or setup instructions change.
7. Submit a clear pull request.

## Updates

Official NEXORA WhatsApp channel:

https://whatsapp.com/channel/0029VbCmque7Noa0J2BLR82e

## Author

Repository owner: [whisperergenzy](https://github.com/whisperergenzy)

GitHub account: [sneakyuser5-netizen](https://github.com/sneakyuser5-netizen)

## License

No license file is currently included in this repository. Reuse and distribution terms are therefore not formally defined.

---

✦ NEXORA — Modular. Extensible. Built for WhatsApp.
