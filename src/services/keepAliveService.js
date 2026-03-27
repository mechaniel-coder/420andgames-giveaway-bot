import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } from "discord.js";

const BUTTON_LABELS = ["Confirm Active", "Still Here", "Keep Earning", "I'm Listening", "Present"];

const TEXT_CHALLENGES_WORDS = [
  ["blue", "ember"], ["green", "spark"], ["red", "cloud"], ["gold", "wave"],
  ["dark", "bloom"], ["swift", "flame"], ["cool", "drift"], ["bright", "pulse"],
  ["deep", "frost"], ["wild", "glow"], ["iron", "leaf"], ["silk", "storm"]
];

const KEEPALIVE_BUTTON_PREFIX = "voice:keepalive:";
const KEEPALIVE_REPLY_TTL_MS = 60_000;

function ephemeral(content) {
  return { content, flags: MessageFlags.Ephemeral };
}

function shuffle(items) {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [copy[index], copy[swapIndex]] = [copy[swapIndex], copy[index]];
  }
  return copy;
}

async function replyAndDelete(message, content, ttlMs = KEEPALIVE_REPLY_TTL_MS) {
  const sent = await message.reply(content).catch(() => null);
  if (!sent) return;
  const timer = setTimeout(() => {
    sent.delete().catch(() => {});
  }, ttlMs);
  timer.unref?.();
}

async function sendAndDelete(channel, payload, ttlMs = KEEPALIVE_REPLY_TTL_MS) {
  const sent = await channel.send(payload).catch(() => null);
  if (!sent) return null;
  const timer = setTimeout(() => {
    sent.delete().catch(() => {});
  }, ttlMs);
  timer.unref?.();
  return sent;
}

export class KeepAliveService {
  constructor(client, activityService, config, logger) {
    this.client = client;
    this.activityService = activityService;
    this.config = config;
    this.logger = logger;
    this.timer = null;
    // Track pending challenges: key "${guildId}:${userId}" -> { messageId, nonce, expiresAt, channelId, type, expectedValue }
    this.pendingChallenges = new Map();
    // Resolved text channel objects cache: vcChannelId -> TextChannel|null
    this.textChannelCache = new Map();
  }

  start() {
    if (!this.config.activity.keepAlive.enabled) {
      this.logger.info("Keep-alive prompts disabled by config");
      return;
    }

    const intervalMs = this.config.activity.keepAlive.intervalSeconds * 1000;
    this.timer = setInterval(() => {
      this.#sendKeepAlivePrompts().catch((error) => {
        this.logger.error("Keep-alive prompt cycle failed", { error: String(error) });
      });
    }, intervalMs);

    this.logger.info("Keep-alive service started", {
      intervalSeconds: this.config.activity.keepAlive.intervalSeconds,
      windowSeconds: this.config.activity.keepAlive.windowSeconds
    });
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.pendingChallenges.clear();
  }

  async validateTextChannels() {
    const map = this.config.activity.voiceTextChannelMap;
    const strict = this.config.activity.voiceTextChannelStrict;
    const monitored = this.config.activity.monitoredVoiceChannelIds;

    for (const vcId of monitored) {
      const textId = map.get(vcId);
      if (!textId) {
        if (strict) {
          this.logger.warn("No text channel mapped for VC (strict mode), keep-alive disabled for this VC", { vcId });
        }
        this.textChannelCache.set(vcId, null);
        continue;
      }

      const channel = await this.client.channels.fetch(textId).catch(() => null);
      if (!channel || !channel.isTextBased()) {
        this.logger.error("Mapped text channel not found or not text-based", { vcId, textId });
        this.textChannelCache.set(vcId, null);
        continue;
      }

      this.textChannelCache.set(vcId, channel);
      this.logger.info("VC text channel mapped and verified", { vcId, textId: channel.id });
    }
  }

  getTextChannelForVc(vcChannelId) {
    return this.textChannelCache.get(vcChannelId) ?? null;
  }

  async #sendKeepAlivePrompts() {
    const usersNeedingPrompt = this.activityService.getUsersNeedingKeepAlive();
    if (usersNeedingPrompt.length === 0) return;

    const windowMs = Math.min(this.config.activity.keepAlive.windowSeconds * 1000, KEEPALIVE_REPLY_TTL_MS);
    const now = Date.now();

    for (const { guildId, userId, channelId } of usersNeedingPrompt) {
      const key = `${guildId}:${userId}`;

      // Don't re-prompt if there's already a pending unexpired challenge
      const existing = this.pendingChallenges.get(key);
      if (existing && existing.expiresAt > now) continue;

      const textChannel = this.getTextChannelForVc(channelId);
      if (!textChannel) {
        if (this.config.activity.voiceTextChannelStrict) continue;
        continue;
      }

      // Guard: only send to the mapped channel for this VC
      const expectedTextId = this.config.activity.voiceTextChannelMap.get(channelId);
      if (expectedTextId && textChannel.id !== expectedTextId) {
        this.logger.warn("Text channel mismatch guard blocked prompt", { channelId, expectedTextId, actualTextId: textChannel.id });
        continue;
      }

      try {
        const challenge = this.#generateChallenge(guildId, userId);
        const message = await sendAndDelete(textChannel, challenge.payload);
        if (!message) continue;

        this.pendingChallenges.set(key, {
          messageId: message.id,
          nonce: challenge.nonce,
          expiresAt: now + windowMs,
          channelId: textChannel.id,
          type: challenge.type,
          expectedValue: challenge.expectedValue
        });

        this.logger.debug("Keep-alive prompt sent", { guildId, userId, channelId, type: challenge.type });
      } catch (error) {
        this.logger.error("Failed to send keep-alive prompt", { guildId, userId, channelId, error: String(error) });
      }
    }
  }

  #generateChallenge(guildId, userId) {
    // 80% button challenge, 20% text challenge
    const useTextChallenge = Math.random() < 0.2;

    if (useTextChallenge) {
      const words = TEXT_CHALLENGES_WORDS[Math.floor(Math.random() * TEXT_CHALLENGES_WORDS.length)];
      const code = `${words[0]} ${words[1]}`;
      const nonce = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

      return {
        type: "text",
        nonce,
        expectedValue: code,
        payload: {
          content: `<@${userId}> Type the 2-word code to keep earning: **${code}**`,
          allowedMentions: { users: [userId] }
        }
      };
    }

    // Button challenge with one correct label and shuffled decoys.
    const nonce = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const labels = shuffle(BUTTON_LABELS).slice(0, Math.min(4, BUTTON_LABELS.length));
    const correctLabel = labels[0];
    const buttons = shuffle(
      labels.map((label) => {
        const isCorrect = label === correctLabel;
        return new ButtonBuilder()
          .setCustomId(`${KEEPALIVE_BUTTON_PREFIX}${nonce}:${isCorrect ? "correct" : `decoy:${label.toLowerCase().replace(/\s+/g, "-")}`}`)
          .setLabel(label)
          .setStyle(isCorrect ? ButtonStyle.Success : ButtonStyle.Secondary);
      })
    );

    const row = new ActionRowBuilder().addComponents(buttons);

    return {
      type: "button",
      nonce,
      expectedValue: `${KEEPALIVE_BUTTON_PREFIX}${nonce}:correct`,
      payload: {
        content: `<@${userId}> Click the matching keep-alive button below to confirm you're active and keep earning voice rewards.`,
        components: [row],
        allowedMentions: { users: [userId] }
      }
    };
  }

  async handleInteraction(interaction) {
    if (!interaction.isButton()) return { handled: false };

    const customId = interaction.customId;
    if (!customId.startsWith(KEEPALIVE_BUTTON_PREFIX)) return { handled: false };

    const userId = interaction.user.id;
    const guildId = interaction.guildId;
    const key = `${guildId}:${userId}`;
    const pending = this.pendingChallenges.get(key);

    if (!pending) {
      await interaction.reply(ephemeral("No active keep-alive check for you.")).catch(() => {});
      return { handled: true };
    }

    if (Date.now() > pending.expiresAt) {
      this.pendingChallenges.delete(key);
      await interaction.reply(ephemeral("This keep-alive check has expired.")).catch(() => {});
      return { handled: true };
    }

    if (customId !== pending.expectedValue) {
      await interaction.reply(ephemeral("This button doesn't match your current check.")).catch(() => {});
      return { handled: true };
    }

    this.activityService.confirmKeepAlive(guildId, userId);
    this.pendingChallenges.delete(key);

    // Remove the original keep-alive prompt after a successful response.
    await interaction.message?.delete?.().catch(() => {});

    await interaction.reply(ephemeral("Active status confirmed. You'll keep earning voice rewards.")).catch(() => {});
    this.logger.debug("Keep-alive confirmed via button", { guildId, userId });
    return { handled: true };
  }

  async handleTextResponse(message) {
    if (message.author.bot) return { handled: false };

    const guildId = message.guild?.id;
    if (!guildId) return { handled: false };

    const userId = message.author.id;
    const key = `${guildId}:${userId}`;
    const pending = this.pendingChallenges.get(key);

    if (!pending || pending.type !== "text") return { handled: false };
    if (Date.now() > pending.expiresAt) {
      this.pendingChallenges.delete(key);
      return { handled: false };
    }

    // Check if message channel matches the mapped VC text channel
    if (message.channelId !== pending.channelId) return { handled: false };

    // For text challenges, the code was displayed in the prompt message
    // Accept any 2-word reply that matches one of the valid codes
    const content = message.content.trim().toLowerCase();
    const isValidCode = content === pending.expectedValue;

    if (isValidCode) {
      this.activityService.confirmKeepAlive(guildId, userId);
      this.pendingChallenges.delete(key);
      message.channel.messages.delete(pending.messageId).catch(() => {});
      await replyAndDelete(message, "Active status confirmed. Keep earning!");
      this.logger.debug("Keep-alive confirmed via text", { guildId, userId });
      return { handled: true };
    }

    return { handled: false };
  }
}
