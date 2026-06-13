# AGENTS.md

## Cursor Cloud specific instructions

This repo is a Discord giveaway/activity bot (Node.js ESM, `discord.js` v14 + `@discordjs/voice`). It uses embedded SQLite via `better-sqlite3` (no external DB server; `DATABASE_PATH` defaults to `./data/bot.db`, auto-created). A local dashboard starts in the same process.

### Services / how to run
- Run the bot: `npm run dev` (watch mode) or `npm start`. Other scripts (`deploy-commands`, `probe-listening`, `diagnose-voice`) are in `package.json`.

### Non-obvious caveats
- The committed `package-lock.json` is out of sync with `package.json` (e.g. `opusscript`), so `npm ci` fails. Use `npm install` instead.
- A real `DISCORD_TOKEN` + `DISCORD_CLIENT_ID` are required. With a placeholder token the bot starts and then logs `Login failed: Error [TokenInvalid]` — expected, not a setup failure.
- Copy `.env.example` to `.env`. Dashboard port defaults to `3420`.
- Voice rewards require `VOICE_CHANNEL_IDS` and the `GuildVoiceStates` + `MessageContent` privileged intents enabled on the bot application.
