import { Client, GatewayIntentBits } from "discord.js";
import { loadConfig } from "./config.js";
import { createLogger } from "./logger.js";
import { BotDatabase } from "./db/database.js";
import { ActivityService } from "./services/activityService.js";
import { GiveawayService } from "./services/giveawayService.js";
import { VoiceMonitorService } from "./services/voiceMonitorService.js";
import { InteractiveChatService } from "./services/interactiveChatService.js";
import { KeepAliveService } from "./services/keepAliveService.js";
import { DashboardService } from "./services/dashboardService.js";
import { registerMessageHandler } from "./handlers/messageHandler.js";
import { registerInteractionHandler } from "./handlers/interactionHandler.js";

const config = loadConfig();
const logger = createLogger(config.logLevel);
const db = new BotDatabase(config.databasePath);

const activityService = new ActivityService(db, config, logger);
const giveawayService = new GiveawayService(db, logger);

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.MessageContent
  ]
});

const interactiveChatService = new InteractiveChatService(client, activityService, giveawayService, config, logger);
const keepAliveService = new KeepAliveService(client, activityService, config, logger);
const voiceMonitor = new VoiceMonitorService(client, config, activityService, logger);
const dashboard = new DashboardService({ db, activityService, giveawayService, voiceMonitor, config, logger, discordClient: client });

registerMessageHandler(client, activityService, interactiveChatService, keepAliveService, logger);
registerInteractionHandler(client, { giveawayService, db, interactiveChatService, keepAliveService }, config, logger);

let sweepTimer = null;

async function runExpirySweep() {
  const ended = giveawayService.recoverExpiredGiveaways();
  for (const item of ended) {
    if (item.ended.ok) {
      const channel = await client.channels.fetch(item.giveaway.channel_id).catch(() => null);
      if (channel && channel.isTextBased()) {
        const winners = item.ended.winners.length
          ? item.ended.winners.map((id, i) => `${i + 1}. <@${id}>`).join("\n")
          : "No winners (no entries).";
        await channel.send(`Giveaway #${item.giveaway.id} has ended automatically.\nWinners:\n${winners}`).catch(() => {});
      }
    }
  }
}

client.once("ready", async () => {
  logger.info("Bot connected", { tag: client.user?.tag, id: client.user?.id });

  await runExpirySweep();
  sweepTimer = setInterval(() => {
    runExpirySweep().catch((error) => {
      logger.error("Expiry sweep failed", { error: String(error) });
    });
  }, 30_000);

  await voiceMonitor.initialize();
  dashboard.start();

  // Pre-fill guild member cache for dashboard display names
  for (const [, guild] of client.guilds.cache) {
    await guild.members.fetch().catch(() => {});
  }

  // Validate keep-alive text channel mappings and start challenge loop
  await keepAliveService.validateTextChannels();
  keepAliveService.start();

  // Seed presence for members already in monitored channels when the bot starts
  for (const [, guild] of client.guilds.cache) {
    for (const channelId of config.activity.monitoredVoiceChannelIds) {
      const channel = guild.channels.cache.get(channelId);
      if (!channel || !channel.isVoiceBased()) continue;
      for (const [, member] of channel.members) {
        if (member.user.bot) continue;
        const vs = member.voice;
        const isMuted = Boolean(vs.selfMute || vs.selfDeaf || vs.serverMute || vs.serverDeaf);
        const selfVideo = Boolean(vs.selfVideo);
        const streaming = Boolean(vs.streaming);
        activityService.handleVoicePresenceJoin({ guildId: guild.id, userId: member.id, channelId, isMuted, selfVideo, streaming });
        // Auto-confirm keep-alive for users already in VC at startup
        activityService.confirmKeepAlive(guild.id, member.id);
        logger.debug("Seeded voice presence on startup", { userId: member.id, channelId, isMuted, selfVideo, streaming });
      }
    }
  }

  interactiveChatService.start();
});

client.on("error", (error) => {
  logger.error("Discord client error", { error: String(error) });
});

async function shutdown(signal) {
  logger.info("Shutting down", { signal });
  if (sweepTimer) {
    clearInterval(sweepTimer);
  }
  interactiveChatService.stop();
  keepAliveService.stop();
  dashboard.stop();
  voiceMonitor.destroy();
  db.close();
  client.destroy();
}

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    shutdown(signal)
      .then(() => process.exit(0))
      .catch((error) => {
        logger.error("Shutdown failed", { error: String(error) });
        process.exit(1);
      });
  });
}

client.login(config.discord.token).catch((error) => {
  logger.error("Login failed", { error: String(error) });
  process.exit(1);
});
