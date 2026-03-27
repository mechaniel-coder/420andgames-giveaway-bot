# Activity Giveaway Bot (Local)

A local Discord bot that awards buds from:
- Message activity (with cooldown + daily cap + channel filters)
- Voice speaking activity (real speaking events via `@discordjs/voice`)

Buds are spent to enter manual giveaways.

## Features in this MVP

- SQLite append-only ticket ledger with idempotent event keys
- Strict anti-abuse defaults
- Manual admin giveaway lifecycle commands
- Restart-safe giveaway expiry sweep on startup and interval
- Interactive chat claim and spark prompts for VC rewards
- Keep-alive prompts tied to mapped text channels
- Local dashboard for leaderboard, live voice state, and admin controls
- Multi-worker voice monitoring using extra bot tokens

## Commands

- `/giveaway-start`
- `/giveaway-status`
- `/giveaway-enter`
- `/giveaway-end`
- `/giveaway-reroll`
- `/my-buds`
- `/my-activity`
- `/chat-status`

## Setup

1. Install Node.js 20+
2. Install dependencies:
   - `npm install`
3. Create env file:
   - Copy `.env.example` to `.env`
   - Fill in your bot token and app IDs
4. Register slash commands:
   - `npm run deploy-commands`
5. Start bot:
   - `npm start`

## Required Discord Bot Privileges

- Gateway intents:
  - `Guilds`
  - `GuildMessages`
  - `GuildVoiceStates`
  - `MessageContent`
- Bot permissions in server:
  - Send Messages
  - Read Message History
  - Connect (for monitored voice channels)
  - View Channels
  - Manage Guild (or set `ADMIN_ROLE_ID` in `.env`)

## Voice Monitoring

Set `VOICE_CHANNEL_IDS` in `.env` (comma-separated voice channel IDs).
The bot joins these channels and listens for speaking start/end signals.

### True Speaking Configuration

These env values control verified voice bud credit:

- `VOICE_SPEAKING_SECONDS_PER_TICKET` (default `30`): speaking seconds required per ticket.
- `VOICE_MIN_SPEECH_BURST_MS` (default `1500`): speaking segments shorter than this are ignored.
- `VOICE_FLUSH_INTERVAL_SECONDS` (default `30`): bucket interval used for idempotent speaking credit event keys.
- `VOICE_REQUIRE_UNMUTED` (default `true`): only credit users when unmuted.
- `VOICE_REQUIRE_UNDEAFENED` (default `true`): only credit users when undeafened.
- `VOICE_SPEECH_GAP_MERGE_MS` (default `1500`): merges short speaking pauses into one continuous segment.
- `VOICE_MAX_SPEECH_SEGMENT_MS` (default `600000`): clamps any single speaking segment to this length (10 min default). Prevents runaway credit from stuck speaking signals.

### Anomaly Detection

- `VOICE_ANOMALY_MAX_CONTINUOUS_MS` (default `1800000`): flag if a user speaks continuously for 30+ min.
- `VOICE_ANOMALY_MAX_HOURLY_RATIO` (default `0.95`): flag if >95% of the last hour is speaking time.
- `VOICE_ANOMALY_MAX_STARTS_PER_MIN` (default `30`): flag if >30 speaking-start events per minute (churn detection).

When any threshold is exceeded, speaking credit is silently blocked until the anomaly window clears.

### Energy Threshold

- `VOICE_ENERGY_CHECK_ENABLED` (default `false`): enable lightweight energy analysis on opus frames.
- `VOICE_ENERGY_RMS_THRESHOLD` (default `10`): minimum RMS value for a frame to count as "active".
- `VOICE_ENERGY_MIN_ACTIVE_FRAMES` (default `5`): segments with fewer active frames are discarded as silence/noise.

No audio is stored or decoded — only byte-level magnitude is checked.

### Keep-Alive Challenges

- `VOICE_KEEPALIVE_ENABLED` (default `true`): periodically prompt VC users to confirm they're present.
- `VOICE_KEEPALIVE_INTERVAL_SECONDS` (default `600`): how often to send a challenge (10 min default).
- `VOICE_KEEPALIVE_WINDOW_SECONDS` (default `120`): time allowed to respond.
- `VOICE_KEEPALIVE_GRACE_SECONDS` (default `1200`): after confirmation, user is good for this duration.

Challenge types: 80% button click (randomized label), 20% type-a-code text challenge.

### VC Text Channel Mapping

- `VOICE_TEXT_CHANNEL_MAP` (default `""`): maps voice channels to text channels for keep-alive prompts. Format: `vcId:textId,vcId:textId`.
- `VOICE_TEXT_CHANNEL_STRICT` (default `true`): when `true`, keep-alive messages only go to mapped text channels. When `false`, falls back to a general channel if no mapping exists.

## Interactive Chat

The bot rotates VC-earned buds into two buckets:
- a passive portion credited automatically
- an interactive portion that must be claimed through chat prompts

It also sends spark prompts that let eligible users spend buds on giveaway entries from chat, with optional event modifiers like happy hour and double spark discounts.

Relevant env:
- `CHAT_UI_ENABLED`
- `CHAT_UI_CHANNEL_ID`
- `CHAT_UI_CLAIM_INTERVAL_SECONDS`
- `CHAT_UI_SPARK_INTERVAL_SECONDS`
- `CHAT_UI_INTERACTIVE_RATIO`
- `CHAT_UI_CLAIM_STREAK_TARGET`
- `CHAT_UI_CLAIM_STREAK_BONUS_BUDS`
- `CHAT_UI_TWO_HOUR_STREAK_BONUS_BUDS`
- `CHAT_UI_HAPPY_HOUR_BONUS_MULTIPLIER`
- `CHAT_UI_DOUBLE_SPARK_DISCOUNT`

## Dashboard

The bot starts a local dashboard with leaderboard, live VC state, giveaway overview, and admin actions.

Relevant env:
- `DASHBOARD_PORT` (default `3420`)
- `DASHBOARD_PASSWORD` (optional)
- `DASHBOARD_BIND` (optional)

Behavior notes:

- Users idling in VC without speaking do not earn tickets.
- Users muted/deafened do not earn speaking credit when strict flags are enabled.
- Credits are emitted as deterministic event keys to reduce duplicate rewards from reconnects.

For concurrent monitoring across multiple voice channels in the same guild, add extra bot tokens to `MONITOR_BOT_TOKENS` (comma-separated). Each bot client can hold one voice connection per guild at a time. With enough monitor bots, channels can be monitored simultaneously instead of rotating.

## Listening Probe

Run `npm run probe-listening` to verify that the main bot token and any monitor bot tokens can:
- log in and reach the ready state
- fetch the configured guild and monitored voice channels
- join assigned voice channels
- observe real `messageCreate` traffic on the main bot
- observe real slash command interactions on the main bot
- report speaking start/end events during a short observation window

Optional env:
- `PROBE_OBSERVE_SECONDS=60`

Notes:
- The probe is standalone and does not start the giveaway bot runtime.
- If you configure more monitored voice channels than ready bot clients, the probe will report the uncovered channels.
- Send a normal message, run a slash command, and speak in one monitored voice channel while the probe is running to verify real events.

## Voice Diagnostic

Run `npm run diagnose-voice` to perform a focused one-bot, one-channel voice handshake test.

It reports:
- whether the voice join payload was sent
- whether Discord returned `VOICE_STATE_UPDATE`
- whether Discord returned `VOICE_SERVER_UPDATE`
- whether the voice adapter received both callbacks
- the voice connection state transitions before timeout or success

Optional env:
- `DIAG_DISCORD_TOKEN` to override `DISCORD_TOKEN`
- `DIAG_GUILD_ID` to override `DISCORD_GUILD_ID`
- `DIAG_VOICE_CHANNEL_ID` to override the first ID in `VOICE_CHANNEL_IDS`
- `DIAG_TIMEOUT_SECONDS=20`

## Notes

- Speaking-based ticket accrual depends on voice event quality and bot connection stability.
- Event idempotency prevents duplicate ticket credits when Discord retries interactions/events.
- Giveaway entries spend buds by default.
