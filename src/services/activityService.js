export class ActivityService {
  constructor(db, config, logger) {
    this.db = db;
    this.config = config;
    this.logger = logger;

    this.lastMessageCreditAt = new Map();
    // voicePresenceData: key "${guildId}:${userId}" -> { guildId, userId, channelId, isActive, selfVideo, streaming }
    this.voicePresenceData = new Map();
    // Accrued buds waiting for next claim cycle.
    this.pendingRoundBuds = new Map();
    // Buds currently claimable by a chat confirmation.
    this.claimableBuds = new Map();
    this.claimStreaks = new Map();
    this.activeTickStreaks = new Map();
    this.cameraHourTicks = new Map();
    this.cameraHourWindowStartedAt = Date.now();
    this.voiceSpeakingSessions = new Map();
    this.voiceSpeakingAccruedMs = new Map();
    this.voiceCreditBuckets = new Map();
    // Keep-alive state: key "${guildId}:${userId}" -> lastConfirmedAt timestamp
    this.keepAliveConfirmedAt = new Map();
    // Anomaly rolling metrics: key "${guildId}:${userId}" -> { segments: [{startMs, durationMs}], startEvents: [timestampMs] }
    this.anomalyMetrics = new Map();

    // Periodically evict anomaly entries for users whose rolling window has fully expired.
    setInterval(() => {
      const nowMs = Date.now();
      for (const [key, metrics] of this.anomalyMetrics) {
        this.#pruneAnomalyMetrics(metrics, nowMs);
        if (metrics.segments.length === 0 && metrics.startEvents.length === 0) {
          this.anomalyMetrics.delete(key);
        }
      }
    }, 10 * 60_000).unref();
  }

  maybeAwardMessageTicket(message) {
    if (!message.guild || !message.member || message.author.bot) {
      return { applied: false, reason: "non-eligible-message" };
    }

    if (!this.db.getActiveGiveaway(message.guild.id)) {
      return { applied: false, reason: "no-active-giveaway" };
    }

    if (!this.#passesChannelRules(message.channelId)) {
      return { applied: false, reason: "channel-filtered" };
    }

    const accountAgeMs = Date.now() - message.author.createdTimestamp;
    const minAgeMs = this.config.activity.minAccountAgeDays * 24 * 60 * 60 * 1000;
    if (accountAgeMs < minAgeMs) {
      return { applied: false, reason: "account-too-new" };
    }

    const lastAt = this.lastMessageCreditAt.get(message.author.id) ?? 0;
    const cooldownMs = this.config.activity.messageCooldownSeconds * 1000;
    if (Date.now() - lastAt < cooldownMs) {
      return { applied: false, reason: "cooldown" };
    }

    const dayStart = new Date();
    dayStart.setUTCHours(0, 0, 0, 0);
    const dailyTotal = this.db.getDailyMessageTickets(message.author.id, dayStart.toISOString());
    if (dailyTotal >= this.config.activity.messageDailyCap) {
      this.db.addUserFlag(message.author.id, "message_daily_cap_hit", `dailyTotal=${dailyTotal}`);
      return { applied: false, reason: "daily-cap" };
    }

    const event = this.db.addTicketEvent({
      userId: message.author.id,
      eventKey: `message:${message.id}`,
      sourceType: "message",
      sourceId: message.id,
      amount: this.config.activity.messageTicketsPerEvent,
      reason: "Message bud reward"
    });

    if (event.applied) {
      this.lastMessageCreditAt.set(message.author.id, Date.now());
    }

    return { applied: event.applied, reason: event.applied ? "credited" : "duplicate" };
  }

  handleVoicePresenceJoin({ guildId, userId, channelId, isMuted, selfVideo = false, streaming = false }) {
    const key = `${guildId}:${userId}`;
    this.voicePresenceData.set(key, {
      guildId,
      userId,
      channelId,
      isActive: !isMuted,
      isMuted,
      selfVideo,
      streaming
    });
  }

  // Called when mute/deafen/camera/stream state changes for a user already in a channel
  handleVoiceStateChange({ guildId, userId, isMuted, selfVideo = false, streaming = false }) {
    const key = `${guildId}:${userId}`;
    const presence = this.voicePresenceData.get(key);
    if (!presence) return;
    presence.isActive = !isMuted;
    presence.isMuted = isMuted;
    presence.selfVideo = selfVideo;
    presence.streaming = streaming;
  }

  handleVoicePresenceLeave({ guildId, userId }) {
    const key = `${guildId}:${userId}`;
    const stop = this.stopSpeakingSession({ guildId, userId, stoppedAt: Date.now(), reason: "left-channel" });
    const flush = this.flushSpeakingCredit({ guildId, userId, trigger: "leave" });
    this.voicePresenceData.delete(key);
    this.voiceSpeakingSessions.delete(key);
    this.voiceSpeakingAccruedMs.delete(key);
    this.voiceCreditBuckets.delete(key);
    return {
      applied: flush.applied,
      reason: flush.reason,
      stopped: stop.stopped,
      amount: flush.amount ?? 0
    };
  }

  startVoiceSpeaking({ guildId, userId }) {
    const key = `${guildId}:${userId}`;
    const presence = this.voicePresenceData.get(key);
    if (!presence || !presence.isActive) {
      return { started: false, reason: "not-eligible" };
    }

    const current = this.voiceSpeakingSessions.get(key);
    if (current?.startedAtMs) {
      return { started: false, reason: "already-speaking" };
    }

    this.voiceSpeakingSessions.set(key, {
      startedAtMs: Date.now()
    });

    return { started: true };
  }

  stopVoiceSpeaking({ guildId, userId, globalBonusMultiplier = 1.0 }) {
    const key = `${guildId}:${userId}`;
    const presence = this.voicePresenceData.get(key);
    const session = this.voiceSpeakingSessions.get(key);
    if (!presence || !session?.startedAtMs) {
      return { applied: false, reason: "no-session" };
    }

    this.voiceSpeakingSessions.delete(key);

    const elapsedMs = Math.max(0, Date.now() - session.startedAtMs);
    const minBurstMs = this.config.activity.voiceMinBurstSeconds * 1000;
    if (elapsedMs < minBurstMs) {
      return { applied: false, reason: "short-burst", elapsedMs };
    }

    let multiplier = 1.0;
    const { cameraMultiplier, streamMultiplier, bothMultiplier } = this.config.activity;
    if (presence.selfVideo && presence.streaming) {
      multiplier = bothMultiplier;
    } else if (presence.selfVideo) {
      multiplier = cameraMultiplier;
    } else if (presence.streaming) {
      multiplier = streamMultiplier;
    }

    const adjustedMs = Math.floor(elapsedMs * multiplier * globalBonusMultiplier);
    const accruedMs = (this.voiceSpeakingAccruedMs.get(key) ?? 0) + adjustedMs;
    const rewardWindowMs = this.config.activity.voiceRewardSeconds * 1000;
    const rewardAmount = this.config.activity.voiceBudsPerTick;
    const minted = Math.floor(accruedMs / rewardWindowMs);
    const buds = minted * rewardAmount;
    const remainderMs = accruedMs % rewardWindowMs;
    this.voiceSpeakingAccruedMs.set(key, remainderMs);

    if (presence.selfVideo) {
      this.#incrementCameraTick(guildId, userId);
    }

    if (buds > 0) {
      this.#addPendingRoundBuds(guildId, userId, buds);
    }

    return {
      applied: buds > 0,
      reason: buds > 0 ? "credited" : "accrued",
      guildId,
      userId,
      channelId: presence.channelId,
      elapsedMs,
      adjustedMs,
      multiplier,
      globalBonusMultiplier,
      buds,
      remainderMs
    };
  }

  startSpeakingSession({ guildId, userId, channelId, startedAt = Date.now() }) {
    const key = `${guildId}:${userId}`;
    const presence = this.voicePresenceData.get(key);
    if (!presence) {
      return { started: false, reason: "not-present" };
    }

    if (presence.channelId !== channelId) {
      return { started: false, reason: "channel-mismatch" };
    }

    if (!presence.isActive) {
      return { started: false, reason: "not-eligible" };
    }

    if (this.config.activity.voiceRequireUnmuted && presence.isMuted) {
      return { started: false, reason: "muted" };
    }

    const existing = this.voiceSpeakingSessions.get(key);
    if (existing?.startedAtMs) {
      return { started: false, reason: "already-speaking" };
    }

    const mergeGapMs = this.config.activity.voiceSpeechGapMergeMs;
    const mergeFrom = this.voiceSpeakingSessions.get(`${key}:lastStoppedAt`) ?? null;
    const effectiveStart = mergeFrom != null && startedAt - mergeFrom <= mergeGapMs ? mergeFrom : startedAt;

    this.voiceSpeakingSessions.set(key, { startedAtMs: effectiveStart, channelId });
    this.recordAnomalySpeakingStart(key);
    return { started: true };
  }

  stopSpeakingSession({ guildId, userId, stoppedAt = Date.now(), reason = "segment-end" }) {
    const key = `${guildId}:${userId}`;
    const presence = this.voicePresenceData.get(key);
    const session = this.voiceSpeakingSessions.get(key);
    if (!session?.startedAtMs) {
      return { stopped: false, reason: "no-session" };
    }

    this.voiceSpeakingSessions.delete(key);
    this.voiceSpeakingSessions.set(`${key}:lastStoppedAt`, stoppedAt);

    // Don't accumulate time if no active giveaway
    if (!this.db.getActiveGiveaway(guildId)) {
      return { stopped: true, reason: "no-active-giveaway", elapsedMs: 0 };
    }

    const elapsedMs = Math.max(0, stoppedAt - session.startedAtMs);
    const minBurstMs = this.config.activity.voiceMinSpeechBurstMs;
    if (elapsedMs < minBurstMs) {
      return { stopped: true, reason: "short-burst", elapsedMs };
    }

    const maxSegmentMs = this.config.activity.voiceMaxSpeechSegmentMs;
    const clampedMs = Math.min(elapsedMs, maxSegmentMs);

    let multiplier = 1.0;
    const { cameraMultiplier, streamMultiplier, bothMultiplier } = this.config.activity;
    if (presence?.selfVideo && presence?.streaming) {
      multiplier = bothMultiplier;
    } else if (presence?.selfVideo) {
      multiplier = cameraMultiplier;
    } else if (presence?.streaming) {
      multiplier = streamMultiplier;
    }

    const adjustedMs = Math.floor(clampedMs * multiplier);
    const accrued = (this.voiceSpeakingAccruedMs.get(key) ?? 0) + adjustedMs;
    this.voiceSpeakingAccruedMs.set(key, accrued);

    this.#recordAnomalySegment(key, stoppedAt, clampedMs);

    return {
      stopped: true,
      reason,
      elapsedMs,
      clampedMs,
      adjustedMs,
      multiplier,
      accruedMs: accrued
    };
  }

  flushSpeakingCredit({ guildId, userId, trigger = "manual", nowMs = Date.now() }) {
    const key = `${guildId}:${userId}`;
    const accruedMs = this.voiceSpeakingAccruedMs.get(key) ?? 0;
    if (accruedMs <= 0) {
      return { applied: false, reason: "no-accrual", amount: 0 };
    }

    if (!this.db.getActiveGiveaway(guildId)) {
      return { applied: false, reason: "no-active-giveaway", amount: 0 };
    }

    // Keep-alive gate
    const keepAlive = this.config.activity.keepAlive;
    if (keepAlive.enabled) {
      const graceMs = keepAlive.graceSeconds * 1000;
      const lastConfirmed = this.keepAliveConfirmedAt.get(key) ?? 0;
      if (nowMs - lastConfirmed > graceMs) {
        return { applied: false, reason: "keepalive-expired", amount: 0 };
      }
    }

    // Anomaly gate
    const anomaly = this.#checkAnomaly(key, nowMs);
    if (anomaly.flagged) {
      this.logger.warn("Voice anomaly detected, pausing credit", { guildId, userId, ...anomaly });
      this.db.addUserFlag(userId, "voice_anomaly", JSON.stringify(anomaly));
      return { applied: false, reason: "anomaly-flagged", amount: 0 };
    }

    const msPerTicket = this.config.activity.voiceSpeakingSecondsPerTicket * 1000;
    const amount = Math.floor(accruedMs / msPerTicket);
    const remainderMs = accruedMs % msPerTicket;
    this.voiceSpeakingAccruedMs.set(key, remainderMs);

    if (amount <= 0) {
      return { applied: false, reason: "accrued", amount: 0, remainderMs };
    }

    const bucketSeconds = this.config.activity.voiceFlushIntervalSeconds;
    const bucketMs = Math.max(1, bucketSeconds) * 1000;
    const bucketStartMs = Math.floor(nowMs / bucketMs) * bucketMs;
    const bucketKey = `${guildId}:${userId}:${bucketStartMs}`;
    const alreadyCredited = this.voiceCreditBuckets.get(key);
    if (alreadyCredited === bucketKey) {
      return { applied: false, reason: "duplicate-bucket", amount: 0, remainderMs };
    }

    this.voiceCreditBuckets.set(key, bucketKey);

    // Feed the bud/claim system — buds are the only currency earned from speaking
    const budsPerTick = this.config.activity.voiceBudsPerTick;
    const buds = amount * budsPerTick;
    if (buds > 0) {
      this.#addPendingRoundBuds(guildId, userId, buds);
    }

    return {
      applied: true,
      reason: "credited",
      amount: buds,
      remainderMs,
      eventKey: `voice-buds:${guildId}:${userId}:${bucketStartMs}`
    };
  }

  // Rotates bud round buckets for the 10-minute "sign for your buds" flow.
  // Anything previously unclaimed is forfeited; current round becomes claimable.
  rotateClaimRound() {
    const forfeited = [];
    const claimables = [];
    const passive = [];
    const keys = new Set([...this.claimableBuds.keys(), ...this.pendingRoundBuds.keys()]);
    const interactiveRatio = this.config.activity.interactiveChat.interactiveRatio;

    for (const key of keys) {
      const [guildId, userId] = key.split(":");
      const oldClaimable = this.claimableBuds.get(key) ?? 0;
      const nextClaimable = this.pendingRoundBuds.get(key) ?? 0;

      if (oldClaimable > 0) {
        forfeited.push({ guildId, userId, amount: oldClaimable });
      }

      if (nextClaimable > 0) {
        const presence = this.voicePresenceData.get(key);
        const channelId = presence?.channelId ?? null;
        const interactionPortion = Math.max(0, Math.round(nextClaimable * interactiveRatio));
        const passivePortion = Math.max(0, nextClaimable - interactionPortion);

        if (passivePortion > 0) {
          const passiveResult = this.db.addTicketEvent({
            userId,
            eventKey: `passive:${guildId}:${userId}:${Date.now()}`,
            sourceType: "voice",
            sourceId: "passive-round",
            amount: passivePortion,
            reason: "Passive VC reward"
          });
          if (passiveResult.applied) {
            passive.push({ guildId, userId, amount: passivePortion });
          }
        }

        if (interactionPortion > 0) {
          this.claimableBuds.set(key, interactionPortion);
          claimables.push({ guildId, userId, amount: interactionPortion, channelId });
        } else {
          this.claimableBuds.delete(key);
        }
      } else {
        this.claimableBuds.delete(key);
      }

      this.pendingRoundBuds.delete(key);
    }

    return { forfeited, claimables, passive };
  }

  claimBuds({ guildId, userId, eventKey, sourceId = "chat-ui", reason = "Claimed voice buds" }) {
    const key = `${guildId}:${userId}`;
    const amount = this.claimableBuds.get(key) ?? 0;
    if (amount <= 0) {
      return { applied: false, reason: "nothing-claimable", amount: 0 };
    }

    const result = this.db.addTicketEvent({
      userId,
      eventKey,
      sourceType: "voice",
      sourceId,
      amount,
      reason
    });

    if (result.applied) {
      this.claimableBuds.delete(key);
      const streak = (this.claimStreaks.get(key) ?? 0) + 1;
      this.claimStreaks.set(key, streak);

      const target = this.config.activity.interactiveChat.claimStreakTarget;
      const bonusAmount = this.config.activity.interactiveChat.claimStreakBonusBuds;
      let streakBonus = 0;
      if (target > 0 && streak % target === 0) {
        const bonusResult = this.db.addTicketEvent({
          userId,
          eventKey: `claim-streak:${guildId}:${userId}:${Date.now()}`,
          sourceType: "voice",
          sourceId,
          amount: bonusAmount,
          reason: `${target}-claim streak bonus`
        });
        if (bonusResult.applied) {
          streakBonus = bonusAmount;
        }
      }

      return { applied: true, amount, streak, streakBonus };
    }

    return { applied: false, reason: "duplicate", amount: 0 };
  }

  resetClaimStreak(guildId, userId) {
    this.claimStreaks.delete(`${guildId}:${userId}`);
  }

  getConnectedUsersByGuild() {
    const grouped = new Map();

    for (const [, presence] of this.voicePresenceData) {
      const list = grouped.get(presence.guildId) ?? [];
      list.push({
        guildId: presence.guildId,
        userId: presence.userId,
        channelId: presence.channelId,
        isActive: presence.isActive,
        selfVideo: Boolean(presence.selfVideo),
        streaming: Boolean(presence.streaming)
      });
      grouped.set(presence.guildId, list);
    }

    return grouped;
  }

  getClaimableAmount(guildId, userId) {
    return this.claimableBuds.get(`${guildId}:${userId}`) ?? 0;
  }

  getBalance(userId) {
    return this.db.getTicketBalance(userId);
  }

  consumeCameraLeadersAndReset() {
    const result = new Map();
    for (const [guildId, users] of this.cameraHourTicks.entries()) {
      let bestUserId = null;
      let bestTicks = 0;
      for (const [userId, ticks] of users.entries()) {
        if (ticks > bestTicks) {
          bestTicks = ticks;
          bestUserId = userId;
        }
      }
      if (bestUserId) {
        result.set(guildId, { userId: bestUserId, ticks: bestTicks });
      }
    }

    this.cameraHourTicks.clear();
    this.cameraHourWindowStartedAt = Date.now();
    return result;
  }

  #addPendingRoundBuds(guildId, userId, amount) {
    const key = `${guildId}:${userId}`;
    const current = this.pendingRoundBuds.get(key) ?? 0;
    this.pendingRoundBuds.set(key, current + amount);
  }

  #incrementCameraTick(guildId, userId) {
    const users = this.cameraHourTicks.get(guildId) ?? new Map();
    users.set(userId, (users.get(userId) ?? 0) + 1);
    this.cameraHourTicks.set(guildId, users);
  }

  #passesChannelRules(channelId) {
    const { messageChannelAllowlist, messageChannelDenylist } = this.config.activity;
    if (messageChannelDenylist.has(channelId)) {
      return false;
    }
    if (messageChannelAllowlist.size > 0 && !messageChannelAllowlist.has(channelId)) {
      return false;
    }
    return true;
  }

  // --- Keep-alive ---

  confirmKeepAlive(guildId, userId) {
    const key = `${guildId}:${userId}`;
    this.keepAliveConfirmedAt.set(key, Date.now());
    return { confirmed: true };
  }

  isKeepAliveValid(guildId, userId) {
    if (!this.config.activity.keepAlive.enabled) return true;
    const key = `${guildId}:${userId}`;
    const graceMs = this.config.activity.keepAlive.graceSeconds * 1000;
    const lastConfirmed = this.keepAliveConfirmedAt.get(key) ?? 0;
    return Date.now() - lastConfirmed <= graceMs;
  }

  getUsersNeedingKeepAlive() {
    const result = [];
    if (!this.config.activity.keepAlive.enabled) return result;
    const graceMs = this.config.activity.keepAlive.graceSeconds * 1000;
    const now = Date.now();
    for (const [key, presence] of this.voicePresenceData) {
      const lastConfirmed = this.keepAliveConfirmedAt.get(key) ?? 0;
      if (now - lastConfirmed > graceMs) {
        result.push({ guildId: presence.guildId, userId: presence.userId, channelId: presence.channelId });
      }
    }
    return result;
  }

  // --- Anomaly tracking ---

  #recordAnomalySegment(key, timestampMs, durationMs) {
    let metrics = this.anomalyMetrics.get(key);
    if (!metrics) {
      metrics = { segments: [], startEvents: [] };
      this.anomalyMetrics.set(key, metrics);
    }
    metrics.segments.push({ startMs: timestampMs - durationMs, durationMs });
    this.#pruneAnomalyMetrics(metrics, timestampMs);
  }

  recordAnomalySpeakingStart(key) {
    let metrics = this.anomalyMetrics.get(key);
    if (!metrics) {
      metrics = { segments: [], startEvents: [] };
      this.anomalyMetrics.set(key, metrics);
    }
    metrics.startEvents.push(Date.now());
  }

  #pruneAnomalyMetrics(metrics, nowMs) {
    const oneHourAgo = nowMs - 3600000;
    metrics.segments = metrics.segments.filter((s) => s.startMs >= oneHourAgo);
    const oneMinuteAgo = nowMs - 60000;
    metrics.startEvents = metrics.startEvents.filter((ts) => ts >= oneMinuteAgo);
  }

  #checkAnomaly(key, nowMs) {
    const metrics = this.anomalyMetrics.get(key);
    if (!metrics) return { flagged: false };

    this.#pruneAnomalyMetrics(metrics, nowMs);
    const cfg = this.config.activity;

    const longestSegmentMs = metrics.segments.reduce((max, s) => Math.max(max, s.durationMs), 0);
    if (longestSegmentMs > cfg.anomalyMaxContinuousMs) {
      return { flagged: true, reason: "continuous-speaking", longestSegmentMs };
    }

    const totalSpeakingMs = metrics.segments.reduce((sum, s) => sum + s.durationMs, 0);
    const hourlyRatio = totalSpeakingMs / 3600000;
    if (hourlyRatio > cfg.anomalyMaxHourlyRatio) {
      return { flagged: true, reason: "high-hourly-ratio", hourlyRatio };
    }

    const startsPerMin = metrics.startEvents.length;
    if (startsPerMin > cfg.anomalyMaxStartsPerMin) {
      return { flagged: true, reason: "event-churn", startsPerMin };
    }

    return { flagged: false };
  }
}
