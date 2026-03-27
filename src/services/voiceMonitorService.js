import { Client, GatewayIntentBits } from "discord.js";
import {
  EndBehaviorType,
  VoiceConnectionStatus,
  entersState,
  getVoiceConnection,
  joinVoiceChannel
} from "@discordjs/voice";

const GATEWAY_LOGIN_STAGGER_MS = 5_000;
const VOICE_JOIN_STAGGER_MS = 2_500;

export class VoiceMonitorService {
  constructor(client, config, activityService, logger) {
    this.mainClient = client;
    this.config = config;
    this.activityService = activityService;
    this.logger = logger;
    this.workers = [];
    /** channelId → { workerId, guildId } */
    this.channelAssignments = new Map();
    this.speakingSubscriptions = new Map();
    this.voiceConnections = new Map();
    /** Tracks pending join to avoid duplicate attempts */
    this.pendingJoins = new Set();
  }

  async initialize() {
    if (this.config.activity.monitoredVoiceChannelIds.size === 0) {
      this.logger.warn("VOICE_CHANNEL_IDS is empty; voice tracking is disabled.");
      return;
    }

    // --- Build worker pool with staggered logins ---
    // Main bot stays out of VCs — only monitor workers join voice channels
    const allWorkers = [{ id: "main", client: this.mainClient, destroyOnShutdown: false }];
    const voiceWorkers = [];

    for (let i = 0; i < this.config.discord.monitorTokens.length; i++) {
      if (i > 0) {
        await new Promise((r) => setTimeout(r, GATEWAY_LOGIN_STAGGER_MS));
      }
      const token = this.config.discord.monitorTokens[i];
      const workerId = `monitor-${i + 1}`;
      const workerClient = new Client({
        intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates]
      });
      try {
        await new Promise((resolve, reject) => {
          workerClient.once("ready", () => resolve());
          workerClient.once("error", reject);
          workerClient.login(token).catch(reject);
        });
        const worker = { id: workerId, client: workerClient, destroyOnShutdown: true };
        allWorkers.push(worker);
        voiceWorkers.push(worker);
        this.logger.info("Monitor worker connected", { workerId, tag: workerClient.user?.tag, id: workerClient.user?.id });
      } catch (error) {
        this.logger.error("Monitor worker failed to connect", { workerId, error: String(error) });
        workerClient.destroy();
      }
    }

    // Fall back to main bot only if no monitor workers are available
    if (voiceWorkers.length === 0) {
      this.logger.warn("No monitor workers available, main bot will join VCs as fallback");
      voiceWorkers.push(allWorkers[0]);
    }

    this.workers = allWorkers;

    // --- Assign one channel per monitor worker (1:1) ---
    const channelIds = [...this.config.activity.monitoredVoiceChannelIds];
    for (let i = 0; i < channelIds.length; i++) {
      const channelId = channelIds[i];
      if (i >= voiceWorkers.length) {
        this.logger.warn("Not enough monitor workers for all channels, channel unmonitored", { channelId, workers: voiceWorkers.length, channels: channelIds.length });
        continue;
      }
      const worker = voiceWorkers[i];
      const guildId = this.config.discord.guildId || await this.#resolveGuildId(worker.client, channelId);
      if (!guildId) {
        this.logger.warn("Could not resolve guild for channel, skipping", { channelId, workerId: worker.id });
        continue;
      }
      this.channelAssignments.set(channelId, { workerId: worker.id, guildId });
    }

    // --- Register voiceStateUpdate on the main client only (it sees all guild events) ---
    // Using a single listener avoids N-duplicate processing across all worker clients.
    this.mainClient.on("voiceStateUpdate", (oldState, newState) => {
      this.#handleVoiceStateUpdate(oldState, newState);
    });

    // --- Cooldown after gateway logins before attempting voice joins ---
    if (voiceWorkers.length > 1) {
      const cooldownMs = 10_000;
      this.logger.info("Waiting for gateway rate limit cooldown before voice joins", { cooldownMs });
      await new Promise((r) => setTimeout(r, cooldownMs));
    }

    // --- Seed: join channels that already have humans ---
    let joinCount = 0;
    for (const [channelId, assignment] of this.channelAssignments) {
      const humanCount = await this.#countHumansInChannel(assignment.guildId, channelId);
      if (humanCount > 0) {
        if (joinCount > 0) {
          await new Promise((r) => setTimeout(r, VOICE_JOIN_STAGGER_MS));
        }
        await this.#joinChannel(channelId);
        joinCount++;
      }
    }

    this.logger.info("Voice monitor initialized", {
      workers: allWorkers.length,
      voiceWorkers: voiceWorkers.length,
      assignedChannels: this.channelAssignments.size,
      activeConnections: this.voiceConnections.size
    });
  }

  // --- Gateway voiceStateUpdate dispatcher ---
  #handleVoiceStateUpdate(oldState, newState) {
    const userId = newState.id ?? oldState.id;
    if (!userId) return;
    const isBot = newState.member?.user?.bot ?? oldState.member?.user?.bot;

    const oldChannelId = oldState.channelId;
    const newChannelId = newState.channelId;

    // Dynamic join: human entered a monitored channel
    if (!isBot && newChannelId && this.channelAssignments.has(newChannelId)) {
      const wasHere = oldChannelId === newChannelId;
      if (!wasHere) {
        // New arrival → ensure we have a voice connection
        this.#joinChannel(newChannelId).catch((err) => {
          this.logger.error("Dynamic voice join failed", { channelId: newChannelId, error: String(err) });
        });
      }
    }

    // Dynamic leave: human left a monitored channel
    if (!isBot && oldChannelId && this.channelAssignments.has(oldChannelId) && oldChannelId !== newChannelId) {
      const assignment = this.channelAssignments.get(oldChannelId);
      this.#maybeLeaveChannel(oldChannelId, assignment.guildId);
    }

    // Forward state changes to activityService for all monitored channels
    for (const channelId of [oldChannelId, newChannelId]) {
      if (!channelId || !this.channelAssignments.has(channelId)) continue;
      const assignment = this.channelAssignments.get(channelId);
      if (isBot) continue;

      const wasHere = oldChannelId === channelId;
      const isHere = newChannelId === channelId;
      if (!wasHere && !isHere) continue;

      const isMuted = Boolean(newState.selfMute || newState.selfDeaf || newState.serverMute || newState.serverDeaf);
      const selfVideo = Boolean(newState.selfVideo);
      const streaming = Boolean(newState.streaming);

      if (!wasHere && isHere) {
        this.activityService.handleVoicePresenceJoin({ guildId: assignment.guildId, userId, channelId, isMuted, selfVideo, streaming });
      } else if (wasHere && !isHere) {
        this.activityService.handleVoicePresenceLeave({ guildId: assignment.guildId, userId });
      } else {
        this.activityService.handleVoiceStateChange({ guildId: assignment.guildId, userId, isMuted, selfVideo, streaming });
      }
    }
  }

  // --- Join a monitored channel (idempotent) ---
  async #joinChannel(channelId) {
    const connKey = this.#connKey(channelId);
    if (this.voiceConnections.has(connKey) || this.pendingJoins.has(channelId)) return;
    this.pendingJoins.add(channelId);

    const assignment = this.channelAssignments.get(channelId);
    if (!assignment) { this.pendingJoins.delete(channelId); return; }

    const worker = this.workers.find((w) => w.id === assignment.workerId);
    if (!worker) { this.pendingJoins.delete(channelId); return; }

    const { guildId } = assignment;
    try {
      const guild = await worker.client.guilds.fetch(guildId).catch(() => null);
      if (!guild) {
        this.logger.warn("Unable to fetch guild for voice join", { workerId: worker.id, guildId, channelId });
        return;
      }

      const connection = joinVoiceChannel({
        guildId,
        channelId,
        adapterCreator: guild.voiceAdapterCreator,
        selfDeaf: false,
        selfMute: true,
        group: worker.id
      });

      await entersState(connection, VoiceConnectionStatus.Ready, 20_000);
      this.voiceConnections.set(connKey, connection);
      this.#attachSpeakingListeners(connection, guildId, channelId);
      this.logger.info("Joined voice channel (dynamic)", { workerId: worker.id, channelId, guildId });
    } catch (error) {
      this.logger.warn("Voice connection attempt failed, will retry", { workerId: worker.id, guildId, channelId, error: String(error) });
      // Retry once after a longer backoff
      try {
        await new Promise((r) => setTimeout(r, 10_000));
        const guild2 = await worker.client.guilds.fetch(guildId).catch(() => null);
        if (guild2) {
          const retry = joinVoiceChannel({
            guildId,
            channelId,
            adapterCreator: guild2.voiceAdapterCreator,
            selfDeaf: false,
            selfMute: true,
            group: worker.id
          });
          await entersState(retry, VoiceConnectionStatus.Ready, 20_000);
          this.voiceConnections.set(connKey, retry);
          this.#attachSpeakingListeners(retry, guildId, channelId);
          this.logger.info("Joined voice channel (retry)", { workerId: worker.id, channelId, guildId });
        }
      } catch (retryErr) {
        this.logger.error("Voice connection failed after retry", { workerId: worker.id, guildId, channelId, error: String(retryErr) });
      }
    } finally {
      this.pendingJoins.delete(channelId);
    }
  }

  // --- Leave a channel if no humans remain ---
  async #maybeLeaveChannel(channelId, guildId) {
    const humanCount = await this.#countHumansInChannel(guildId, channelId);
    if (humanCount > 0) return;

    const connKey = this.#connKey(channelId);
    const connection = this.voiceConnections.get(connKey);
    if (!connection) return;

    // Clean up speaking subscriptions for this channel
    for (const [key, sub] of this.speakingSubscriptions) {
      if (key.includes(`:${channelId}:`)) {
        if (sub.sessionActive) {
          const parts = key.split(":");
          const userId = parts[2];
          this.activityService.stopSpeakingSession({ guildId, userId, stoppedAt: Date.now(), reason: "channel-empty" });
          this.activityService.flushSpeakingCredit({ guildId, userId, trigger: "channel-empty" });
        }
        sub.opus.destroy();
        this.speakingSubscriptions.delete(key);
      }
    }

    connection.destroy();
    this.voiceConnections.delete(connKey);
    this.logger.info("Left voice channel (empty)", { channelId, guildId });
  }

  // --- Count non-bot members in a channel ---
  async #countHumansInChannel(guildId, channelId) {
    // Use mainClient since it always has guild cache
    const guild = this.mainClient.guilds.cache.get(guildId) ?? await this.mainClient.guilds.fetch(guildId).catch(() => null);
    if (!guild) return 0;
    const channel = guild.channels.cache.get(channelId);
    if (!channel || !channel.isVoiceBased()) return 0;
    let count = 0;
    for (const [, member] of channel.members) {
      if (!member.user.bot) count++;
    }
    return count;
  }

  // --- Attach speaking + opus listeners to a live connection ---
  #attachSpeakingListeners(connection, guildId, channelId) {
    const receiver = connection.receiver;

    // PRIMARY: SpeakingMap "end" fires 100ms after last audio packet — reliable session closer
    receiver.speaking.on("end", (userId) => {
      const subKey = `${guildId}:${channelId}:${userId}`;
      const sub = this.speakingSubscriptions.get(subKey);
      if (!sub || !sub.sessionActive) return;

      this.#processSpeakingEnd(guildId, channelId, userId, sub, "speaking-end");
      // Keep opus subscription alive for reuse (AfterInactivity fallback will clean it up)
      sub.sessionActive = false;
      sub.activeFrames = 0;
      sub.totalFrames = 0;
    });

    // Speaking start: fires on first audio packet after silence gap
    receiver.speaking.on("start", (userId) => {
      const started = this.activityService.startSpeakingSession({ guildId, userId, channelId, startedAt: Date.now() });
      if (!started.started) {
        this.logger.debug("Voice speaking start ignored", { guildId, userId, channelId, reason: started.reason });
        return;
      }

      const subKey = `${guildId}:${channelId}:${userId}`;
      const existing = this.speakingSubscriptions.get(subKey);
      if (existing) {
        // Reuse existing opus subscription — just mark session active & reset energy counters
        existing.sessionActive = true;
        existing.activeFrames = 0;
        existing.totalFrames = 0;
        return;
      }

      // First time seeing this user — create opus subscription
      const opus = receiver.subscribe(userId, {
        end: {
          behavior: EndBehaviorType.AfterInactivity,
          duration: 5_000 // Safety net: stream ends after 5s of no packets
        }
      });

      const sub = { opus, activeFrames: 0, totalFrames: 0, sessionActive: true };

      // Energy tracking (in-memory only, no audio stored)
      if (this.config.activity.energyCheckEnabled) {
        opus.on("data", (chunk) => {
          if (!sub.sessionActive) return;
          sub.totalFrames++;
          let sum = 0;
          for (let i = 0; i < chunk.length; i++) {
            const val = chunk[i] - 128;
            sum += val * val;
          }
          const rms = Math.sqrt(sum / Math.max(1, chunk.length));
          if (rms >= this.config.activity.energyRmsThreshold) {
            sub.activeFrames++;
          }
        });
      } else {
        // Must consume data to prevent internal buffer backpressure
        opus.resume();
      }

      // FALLBACK: opus stream closed (AfterInactivity timeout, connection drop, or error)
      opus.on("close", () => {
        const sub = this.speakingSubscriptions.get(subKey);
        if (!sub) return;
        if (sub.sessionActive) {
          this.#processSpeakingEnd(guildId, channelId, userId, sub, "opus-close");
        }
        this.speakingSubscriptions.delete(subKey);
      });

      opus.on("error", (err) => {
        const sub = this.speakingSubscriptions.get(subKey);
        if (!sub) return;
        this.logger.debug("Opus stream error", { guildId, userId, channelId, error: String(err) });
        if (sub.sessionActive) {
          this.#processSpeakingEnd(guildId, channelId, userId, sub, "opus-error");
        }
        this.speakingSubscriptions.delete(subKey);
      });

      this.speakingSubscriptions.set(subKey, sub);
    });
  }

  #processSpeakingEnd(guildId, channelId, userId, sub, trigger) {
    const { activeFrames, totalFrames } = sub;
    const lowEnergy = this.config.activity.energyCheckEnabled &&
      totalFrames > 0 &&
      activeFrames < this.config.activity.energyMinActiveFrames;

    if (lowEnergy) {
      this.logger.debug("Voice segment low energy, skipping credit", {
        guildId, userId, channelId, activeFrames, totalFrames
      });
      this.activityService.stopSpeakingSession({ guildId, userId, stoppedAt: Date.now(), reason: "low-energy" });
      return;
    }

    const stop = this.activityService.stopSpeakingSession({
      guildId, userId, stoppedAt: Date.now(), reason: trigger
    });
    const credit = this.activityService.flushSpeakingCredit({ guildId, userId, trigger });
    if (stop.stopped || credit.applied || credit.reason === "accrued") {
      this.logger.debug("Voice speaking segment processed", { ...stop, ...credit, guildId, userId, channelId });
    }
  }

  #connKey(channelId) {
    const assignment = this.channelAssignments.get(channelId);
    return assignment ? `${assignment.workerId}:${assignment.guildId}:${channelId}` : channelId;
  }

  async #resolveGuildId(client, channelId) {
    const channel = await client.channels.fetch(channelId).catch(() => null);
    return channel?.guild?.id ?? null;
  }

  destroy() {
    for (const [, subscription] of this.speakingSubscriptions) {
      subscription.destroy();
    }
    this.speakingSubscriptions.clear();

    for (const [, connection] of this.voiceConnections) {
      connection.destroy();
    }
    this.voiceConnections.clear();

    for (const worker of this.workers) {
      if (worker.destroyOnShutdown) {
        worker.client.destroy();
      }
    }
    this.workers = [];
    this.channelAssignments.clear();
  }
}
