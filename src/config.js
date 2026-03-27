import dotenv from "dotenv";
import { z } from "zod";

dotenv.config();

const DEFAULT_CHAT_UI_CHANNEL_ID = "1459683821392761063";

const envSchema = z.object({
  DISCORD_TOKEN: z.string().min(1),
  MONITOR_BOT_TOKENS: z.string().optional().default(""),
  DISCORD_CLIENT_ID: z.string().min(1),
  DISCORD_GUILD_ID: z.string().optional().default(""),
  DATABASE_PATH: z.string().min(1).default("./data/bot.db"),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
  MIN_ACCOUNT_AGE_DAYS: z.coerce.number().int().min(0).default(7),
  MESSAGE_COOLDOWN_SECONDS: z.coerce.number().int().min(0).default(45),
  MESSAGE_DAILY_CAP: z.coerce.number().int().min(0).default(40),
  MESSAGE_TICKETS_PER_EVENT: z.coerce.number().int().min(1).default(1),
  VOICE_BUDS_PER_TICK: z.coerce.number().int().min(1).default(10),
  VOICE_TICK_SECONDS: z.coerce.number().int().min(30).default(180),
  VOICE_REWARD_SECONDS: z.coerce.number().int().min(5).default(30),
  VOICE_MIN_BURST_SECONDS: z.coerce.number().int().min(1).default(6),
  VOICE_SPEAKING_SECONDS_PER_TICKET: z.coerce.number().int().min(5).default(30),
  VOICE_MIN_SPEECH_BURST_MS: z.coerce.number().int().min(0).default(200),
  VOICE_FLUSH_INTERVAL_SECONDS: z.coerce.number().int().min(5).default(30),
  VOICE_REQUIRE_UNMUTED: z
    .string()
    .optional()
    .default("true")
    .transform((value) => ["1", "true", "yes", "on"].includes(value.toLowerCase())),
  VOICE_REQUIRE_UNDEAFENED: z
    .string()
    .optional()
    .default("true")
    .transform((value) => ["1", "true", "yes", "on"].includes(value.toLowerCase())),
  VOICE_SPEECH_GAP_MERGE_MS: z.coerce.number().int().min(0).default(1500),
  VOICE_MAX_SPEECH_SEGMENT_MS: z.coerce.number().int().min(10000).default(600000),
  VOICE_SHORT_BURST_SUPPRESSION_THRESHOLD: z.coerce.number().int().min(1).default(5),
  VOICE_CAMERA_MULTIPLIER: z.coerce.number().min(1).default(1.05),
  VOICE_STREAM_MULTIPLIER: z.coerce.number().min(1).default(1.05),
  VOICE_BOTH_MULTIPLIER: z.coerce.number().min(1).default(1.125),
  VOICE_ANOMALY_MAX_CONTINUOUS_MS: z.coerce.number().int().min(60000).default(600000),
  VOICE_ANOMALY_MAX_HOURLY_RATIO: z.coerce.number().min(0.1).max(1).default(0.85),
  VOICE_ANOMALY_MAX_STARTS_PER_MIN: z.coerce.number().int().min(5).default(30),
  VOICE_ENERGY_CHECK_ENABLED: z
    .string()
    .optional()
    .default("false")
    .transform((value) => ["1", "true", "yes", "on"].includes(value.toLowerCase())),
  VOICE_ENERGY_RMS_THRESHOLD: z.coerce.number().min(0).default(100),
  VOICE_ENERGY_MIN_ACTIVE_FRAMES: z.coerce.number().int().min(1).default(10),
  VOICE_KEEPALIVE_ENABLED: z
    .string()
    .optional()
    .default("true")
    .transform((value) => ["1", "true", "yes", "on"].includes(value.toLowerCase())),
  VOICE_KEEPALIVE_INTERVAL_SECONDS: z.coerce.number().int().min(60).default(900),
  VOICE_KEEPALIVE_WINDOW_SECONDS: z.coerce.number().int().min(30).default(120),
  VOICE_KEEPALIVE_GRACE_SECONDS: z.coerce.number().int().min(60).default(1200),
  VOICE_TEXT_CHANNEL_MAP: z.string().optional().default(""),
  VOICE_TEXT_CHANNEL_STRICT: z
    .string()
    .optional()
    .default("true")
    .transform((value) => ["1", "true", "yes", "on"].includes(value.toLowerCase())),
  CHAT_UI_ENABLED: z
    .string()
    .optional()
    .default("true")
    .transform((value) => ["1", "true", "yes", "on"].includes(value.toLowerCase())),
  CHAT_UI_CHANNEL_ID: z.string().optional().default(DEFAULT_CHAT_UI_CHANNEL_ID),
  CHAT_UI_CLAIM_INTERVAL_SECONDS: z.coerce.number().int().min(30).default(600),
  CHAT_UI_SPARK_INTERVAL_SECONDS: z.coerce.number().int().min(60).default(3600),
  CHAT_UI_CLAIM_REPLY_WINDOW_SECONDS: z.coerce.number().int().min(30).default(600),
  CHAT_UI_SPARK_REPLY_WINDOW_SECONDS: z.coerce.number().int().min(60).default(3600),
  CHAT_UI_CLAIM_PROMPT_COOLDOWN_SECONDS: z.coerce.number().int().min(60).default(1500),
  CHAT_UI_SPARK_PROMPT_COOLDOWN_SECONDS: z.coerce.number().int().min(60).default(5400),
  CHAT_UI_QUIET_CHAT_WINDOW_SECONDS: z.coerce.number().int().min(30).default(120),
  CHAT_UI_QUIET_CHAT_THRESHOLD: z.coerce.number().int().min(1).default(10),
  CHAT_UI_QUIET_VC_THRESHOLD: z.coerce.number().int().min(2).default(6),
  CHAT_UI_INTERACTIVE_RATIO: z.coerce.number().min(0).max(1).default(0.25),
  CHAT_UI_CLAIM_STREAK_TARGET: z.coerce.number().int().min(2).default(3),
  CHAT_UI_CLAIM_STREAK_BONUS_BUDS: z.coerce.number().int().min(1).default(15),
  CHAT_UI_TWO_HOUR_STREAK_BONUS_BUDS: z.coerce.number().int().min(1).default(30),
  CHAT_UI_HAPPY_HOUR_BONUS_MULTIPLIER: z.coerce.number().min(1).default(1.1),
  CHAT_UI_EVENT_WINDOW_MINUTES: z.coerce.number().int().min(10).default(30),
  CHAT_UI_DOUBLE_SPARK_DISCOUNT: z.coerce.number().min(0.1).max(1).default(0.5),
  MESSAGE_CHANNEL_ALLOWLIST: z.string().optional().default(""),
  MESSAGE_CHANNEL_DENYLIST: z.string().optional().default(""),
  VOICE_CHANNEL_IDS: z.string().optional().default(""),
  ADMIN_ROLE_ID: z.string().optional().default(""),
  DASHBOARD_PORT: z.coerce.number().int().min(1024).max(65535).default(3420),
  DASHBOARD_PASSWORD: z.string().optional().default(""),
  DASHBOARD_BIND: z.string().optional().default("")
});

function splitIds(value) {
  return new Set(
    value
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean)
  );
}

function splitList(value) {
  return value
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
}

function parseChannelMap(value) {
  const map = new Map();
  if (!value) return map;
  for (const pair of value.split(",")) {
    const [vcId, textId] = pair.split(":").map((s) => s.trim());
    if (vcId && textId) {
      map.set(vcId, textId);
    }
  }
  return map;
}

export function loadConfig() {
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const details = parsed.error.errors.map((entry) => `${entry.path.join(".")}: ${entry.message}`).join("; ");
    throw new Error(`Invalid environment configuration: ${details}`);
  }

  const env = parsed.data;
  return {
    discord: {
      token: env.DISCORD_TOKEN,
      monitorTokens: splitList(env.MONITOR_BOT_TOKENS),
      clientId: env.DISCORD_CLIENT_ID,
      guildId: env.DISCORD_GUILD_ID || null
    },
    databasePath: env.DATABASE_PATH,
    logLevel: env.LOG_LEVEL,
    adminRoleId: env.ADMIN_ROLE_ID || null,
    dashboardPort: env.DASHBOARD_PORT,
    dashboardPassword: env.DASHBOARD_PASSWORD || "",
    dashboardBind: env.DASHBOARD_BIND || "",
    activity: {
      minAccountAgeDays: env.MIN_ACCOUNT_AGE_DAYS,
      messageCooldownSeconds: env.MESSAGE_COOLDOWN_SECONDS,
      messageDailyCap: env.MESSAGE_DAILY_CAP,
      messageTicketsPerEvent: env.MESSAGE_TICKETS_PER_EVENT,
      messageChannelAllowlist: splitIds(env.MESSAGE_CHANNEL_ALLOWLIST),
      messageChannelDenylist: splitIds(env.MESSAGE_CHANNEL_DENYLIST),
      voiceBudsPerTick: env.VOICE_BUDS_PER_TICK,
      voiceTickSeconds: env.VOICE_TICK_SECONDS,
      voiceRewardSeconds: env.VOICE_REWARD_SECONDS,
      voiceMinBurstSeconds: env.VOICE_MIN_BURST_SECONDS,
      voiceSpeakingSecondsPerTicket: env.VOICE_SPEAKING_SECONDS_PER_TICKET,
      voiceMinSpeechBurstMs: env.VOICE_MIN_SPEECH_BURST_MS,
      voiceFlushIntervalSeconds: env.VOICE_FLUSH_INTERVAL_SECONDS,
      voiceRequireUnmuted: env.VOICE_REQUIRE_UNMUTED,
      voiceRequireUndeafened: env.VOICE_REQUIRE_UNDEAFENED,
      voiceSpeechGapMergeMs: env.VOICE_SPEECH_GAP_MERGE_MS,
      voiceMaxSpeechSegmentMs: env.VOICE_MAX_SPEECH_SEGMENT_MS,
      voiceShortBurstSuppressionThreshold: env.VOICE_SHORT_BURST_SUPPRESSION_THRESHOLD,
      cameraMultiplier: env.VOICE_CAMERA_MULTIPLIER,
      streamMultiplier: env.VOICE_STREAM_MULTIPLIER,
      bothMultiplier: env.VOICE_BOTH_MULTIPLIER,
      anomalyMaxContinuousMs: env.VOICE_ANOMALY_MAX_CONTINUOUS_MS,
      anomalyMaxHourlyRatio: env.VOICE_ANOMALY_MAX_HOURLY_RATIO,
      anomalyMaxStartsPerMin: env.VOICE_ANOMALY_MAX_STARTS_PER_MIN,
      energyCheckEnabled: env.VOICE_ENERGY_CHECK_ENABLED,
      energyRmsThreshold: env.VOICE_ENERGY_RMS_THRESHOLD,
      energyMinActiveFrames: env.VOICE_ENERGY_MIN_ACTIVE_FRAMES,
      keepAlive: {
        enabled: env.VOICE_KEEPALIVE_ENABLED,
        intervalSeconds: env.VOICE_KEEPALIVE_INTERVAL_SECONDS,
        windowSeconds: env.VOICE_KEEPALIVE_WINDOW_SECONDS,
        graceSeconds: env.VOICE_KEEPALIVE_GRACE_SECONDS
      },
      voiceTextChannelMap: parseChannelMap(env.VOICE_TEXT_CHANNEL_MAP),
      voiceTextChannelStrict: env.VOICE_TEXT_CHANNEL_STRICT,
      monitoredVoiceChannelIds: splitIds(env.VOICE_CHANNEL_IDS),
      interactiveChat: {
        enabled: env.CHAT_UI_ENABLED,
        channelId: env.CHAT_UI_CHANNEL_ID?.trim() || DEFAULT_CHAT_UI_CHANNEL_ID,
        claimIntervalSeconds: env.CHAT_UI_CLAIM_INTERVAL_SECONDS,
        sparkIntervalSeconds: env.CHAT_UI_SPARK_INTERVAL_SECONDS,
        claimReplyWindowSeconds: env.CHAT_UI_CLAIM_REPLY_WINDOW_SECONDS,
        sparkReplyWindowSeconds: env.CHAT_UI_SPARK_REPLY_WINDOW_SECONDS,
        claimPromptCooldownSeconds: env.CHAT_UI_CLAIM_PROMPT_COOLDOWN_SECONDS,
        sparkPromptCooldownSeconds: env.CHAT_UI_SPARK_PROMPT_COOLDOWN_SECONDS,
        quietChatWindowSeconds: env.CHAT_UI_QUIET_CHAT_WINDOW_SECONDS,
        quietChatThreshold: env.CHAT_UI_QUIET_CHAT_THRESHOLD,
        quietVcThreshold: env.CHAT_UI_QUIET_VC_THRESHOLD,
        interactiveRatio: env.CHAT_UI_INTERACTIVE_RATIO,
        claimStreakTarget: env.CHAT_UI_CLAIM_STREAK_TARGET,
        claimStreakBonusBuds: env.CHAT_UI_CLAIM_STREAK_BONUS_BUDS,
        twoHourStreakBonusBuds: env.CHAT_UI_TWO_HOUR_STREAK_BONUS_BUDS,
        happyHourBonusMultiplier: env.CHAT_UI_HAPPY_HOUR_BONUS_MULTIPLIER,
        eventWindowMinutes: env.CHAT_UI_EVENT_WINDOW_MINUTES,
        doubleSparkDiscount: env.CHAT_UI_DOUBLE_SPARK_DISCOUNT
      }
    }
  };
}
