import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } from "discord.js";

const YES_PATTERN = /^(yes|y|yeah|yep|sure|ok|okay|spark|light|roll|bet)\b/i;
const NO_PATTERN = /^(no|n|nah|nope|pass|skip)\b/i;
const SIGN_PATTERN = /^(sign|signed|claim|collect|pickup|pick up)\b/i;

const CLAIM_SIGN_BUTTON_ID = "chatui:claim:sign";
const SPARK_YES_BUTTON_ID = "chatui:spark:yes";
const SPARK_PASS_BUTTON_ID = "chatui:spark:pass";

const CLAIM_PROMPTS = [
  "@{username} The green courier just rolled through. Sign with your username to claim **{amount} buds**.",
  "@{username} Fresh pack delivery. Drop your username to claim **{amount} buds** before it moves on.",
  "@{username} Bud van at the curb. Reply with your username to sign and grab **{amount} buds**.",
  "@{username} Dispensary drop-off is here. Type your username to claim **{amount} buds**.",
  "@{username} The stash runner pulled up. Sign with your username for **{amount} buds**.",
  "@{username} Smoke supply check-in. Reply with your username to pick up **{amount} buds**.",
  "@{username} Buds on deck. Confirm with your username to collect **{amount} buds**.",
  "@{username} Nug courier says your package is ready. Type your username for **{amount} buds**.",
  "@{username} Green room delivery arrived. Sign with your username to claim **{amount} buds**.",
  "@{username} The herb distributor is waiting on your signature. Reply with your username for **{amount} buds**.",
  "@{username} Rolling supply shipment touched down. Type your username to claim **{amount} buds**.",
  "@{username} The smoke wagon just parked. Sign with your username for **{amount} buds**.",
  "@{username} Pre-roll payroll is here. Reply with your username to secure **{amount} buds**.",
  "@{username} Bud clerk at the window. Drop your username to collect **{amount} buds**.",
  "@{username} Your stash package is ready for pickup. Username reply claims **{amount} buds**.",
  "@{username} Green delivery ping. Type your username and take **{amount} buds**.",
  "@{username} The nug accountant is waiting. Sign with your username for **{amount} buds**.",
  "@{username} Kush carrier arrived. Reply with your username to claim **{amount} buds**.",
  "@{username} Bud transfer window is open. Username reply unlocks **{amount} buds**.",
  "@{username} New harvest payout just dropped. Type your username for **{amount} buds**.",
  "@{username} Stoner stipend is ready. Sign with username to claim **{amount} buds**."
];

const CLAIM_RETRY_REPLIES = [
  "Almost. Sign with your exact username to claim your buds.",
  "Not signed yet. Drop your username to lock in your buds.",
  "Courier still waiting. Reply with your username to claim.",
  "Need your username on the receipt to release your buds.",
  "Close, but I still need your username for the claim.",
  "Receipt won’t clear without your username.",
  "Try again: username only to sign for delivery.",
  "No signature match yet. Use your username.",
  "Still pending. Send your username to complete pickup.",
  "Wrong format for this pickup. Username gets it done.",
  "The courier can’t release buds until your username lands.",
  "One more hit: reply with your username.",
  "Claim not verified. Username required.",
  "Your package is waiting, just drop your username."
];

const CLAIM_SUCCESS_REPLIES = [
  "Signed and sealed. You just picked up **{amount} buds**.",
  "Claim complete. **{amount} buds** added to your stash.",
  "Delivery accepted. You received **{amount} buds**.",
  "Stash secured. **{amount} buds** are now yours.",
  "Pickup confirmed. **{amount} buds** hit your balance.",
  "Perfect signature. **{amount} buds** delivered.",
  "Supply secured. **{amount} buds** added to stash.",
  "Nice timing. **{amount} buds** are now in your pocket.",
  "Delivery complete. **{amount} buds** credited.",
  "Logged and loaded. **{amount} buds** received.",
  "Claim stamped. **{amount} buds** transferred.",
  "Green light. **{amount} buds** successfully claimed.",
  "Payment in buds complete: **{amount}** added.",
  "Signed clean. **{amount} buds** now available."
];

const CLAIM_EMPTY_REPLIES = [
  "No claimable buds are waiting right now.",
  "Nothing to pick up this round.",
  "Your claim window is clear at the moment.",
  "No buds queued to claim right now.",
  "No pending delivery for you this cycle.",
  "Inventory says nothing is waiting to claim.",
  "No pickup queued for you this minute.",
  "No buds in claim state right now.",
  "Claim shelf is empty for you at the moment.",
  "Nothing ready for signature right now.",
  "No current delivery to sign for.",
  "No buds to claim right now.",
  "All clear, no claimable buds currently.",
  "No stash package pending right now."
];

const SPARK_PROMPTS = [
  "<@{userId}> Time to spark one? Reply **yes** to spend **{entryCost} buds** for 1 ticket in giveaway #{giveawayId}.",
  "<@{userId}> Roll it up? Say **yes** to trade **{entryCost} buds** for 1 giveaway ticket (#{giveawayId}).",
  "<@{userId}> Blaze break check. Reply **yes** to burn **{entryCost} buds** for 1 ticket in giveaway #{giveawayId}.",
  "<@{userId}> Spark or pass? Hit **yes** to spend **{entryCost} buds** on 1 ticket for giveaway #{giveawayId}.",
  "<@{userId}> The blunt is ready. Reply **yes** to use **{entryCost} buds** for 1 ticket in giveaway #{giveawayId}.",
  "<@{userId}> Want in on the next draw? Say **yes** to spend **{entryCost} buds** for 1 ticket (giveaway #{giveawayId}).",
  "<@{userId}> Light one up for the raffle? Reply **yes** and spend **{entryCost} buds** for 1 ticket.",
  "<@{userId}> Stash to ticket conversion is open. Say **yes** to spend **{entryCost} buds** for giveaway #{giveawayId}.",
  "<@{userId}> Feeling lucky? Reply **yes** to spark **{entryCost} buds** into 1 ticket.",
  "<@{userId}> Roll now or hold? Type **yes** to spend **{entryCost} buds** for 1 ticket in giveaway #{giveawayId}.",
  "<@{userId}> Burn one for the board? Reply **yes** to spend **{entryCost} buds** for ticket #{giveawayId}.",
  "<@{userId}> Joint check: type **yes** to drop **{entryCost} buds** into giveaway #{giveawayId}.",
  "<@{userId}> Spark meter is up. **yes** spends **{entryCost} buds** for one ticket in #{giveawayId}.",
  "<@{userId}> Ready to roll your odds? Reply **yes** and spend **{entryCost} buds** for 1 ticket.",
  "<@{userId}> Puff for probability? Type **yes** to convert **{entryCost} buds** into a ticket.",
  "<@{userId}> Fire one into the giveaway? **yes** spends **{entryCost} buds** for ticket #{giveawayId}.",
  "<@{userId}> Lottery lighter is lit. Reply **yes** to spend **{entryCost} buds**.",
  "<@{userId}> Want another shot? Say **yes** to roll **{entryCost} buds** into 1 entry.",
  "<@{userId}> Spin up your luck: **yes** = **{entryCost} buds** for giveaway #{giveawayId}.",
  "<@{userId}> Smoke and chance combo is live. Reply **yes** to spend **{entryCost} buds**.",
  "<@{userId}> Stash-to-ticket portal open. Type **yes** for a **{entryCost} bud** conversion."
];

const SPARK_SKIP_REPLIES = [
  "No spark this round. Your buds stay stacked.",
  "Pass accepted. Buds rolled over.",
  "Holding your stash for later. No spend this round.",
  "Skipped. Your buds stay in the jar.",
  "No burn this time. Balance carries forward.",
  "All good, stash saved for later.",
  "Skipping this spark. Buds remain untouched.",
  "You held this round. Balance stays loaded.",
  "No entry spent. Bud bank remains the same.",
  "Cool down round. Your buds are safe.",
  "No light-up this time, buds preserved.",
  "Pass logged. Rolling your buds forward.",
  "Stash protected. No spend processed.",
  "Skipping accepted. You keep full balance."
];

const SPARK_SUCCESS_REPLIES = [
  "Blunt sparked. **{entryCost} buds** spent for 1 ticket.",
  "Ticket rolled. Spent **{entryCost} buds**.",
  "You sparked in. **{entryCost} buds** converted to 1 ticket.",
  "Flame on. **{entryCost} buds** burned for 1 ticket.",
  "Entry locked. **{entryCost} buds** spent successfully.",
  "Spark confirmed. **{entryCost} buds** moved into one ticket.",
  "You rolled in. **{entryCost} buds** converted cleanly.",
  "Done. **{entryCost} buds** burned for raffle power.",
  "Ticket minted. Cost: **{entryCost} buds**.",
  "You’re in the pot. **{entryCost} buds** spent.",
  "Raffle fuel added: **{entryCost} buds**.",
  "Lucky move. **{entryCost} buds** exchanged for a ticket.",
  "Spark successful. One ticket secured for **{entryCost} buds**.",
  "That hit landed. **{entryCost} buds** spent on entry."
];

const SPARK_FAIL_REPLIES = [
  "Could not spark this round: {reason}",
  "Spark attempt failed: {reason}",
  "No ticket this time: {reason}",
  "Could not convert buds right now: {reason}",
  "Spark blocked: {reason}",
  "No ignition: {reason}",
  "Couldn’t roll this one: {reason}",
  "Entry conversion failed: {reason}",
  "No ticket generated: {reason}",
  "Spark denied for now: {reason}",
  "Your roll didn’t go through: {reason}",
  "System said no this round: {reason}",
  "Could not spend buds this time: {reason}",
  "The spark fizzled: {reason}"
];

const CHILL_PACK = {
  claimPrompt: [
    "@{username} Chill check-in: sign with your username to claim **{amount} buds**.",
    "@{username} Easy pickup window is open. Username reply claims **{amount} buds**.",
    "@{username} Smooth delivery is here. Drop your username for **{amount} buds**.",
    "@{username} Quiet stash drop. Sign with username to collect **{amount} buds**.",
    "@{username} Calm roll call: username reply secures **{amount} buds**."
  ],
  sparkPrompt: [
    "<@{userId}> Chill spark? Reply **yes** to spend **{entryCost} buds** for giveaway #{giveawayId}.",
    "<@{userId}> Low-key roll in? **yes** spends **{entryCost} buds** for one ticket.",
    "<@{userId}> Smooth entry time. Say **yes** to convert **{entryCost} buds**.",
    "<@{userId}> Relaxed raffle check. Type **yes** for a **{entryCost} bud** entry.",
    "<@{userId}> Easy spark window open. Reply **yes** to spend **{entryCost} buds**."
  ],
  sparkSuccess: [
    "Clean spark. **{entryCost} buds** spent.",
    "Nice and easy. **{entryCost} buds** converted to one ticket.",
    "Smooth entry locked for **{entryCost} buds**.",
    "Rolled in quietly. **{entryCost} buds** spent.",
    "Calm clutch. **{entryCost} buds** burned for entry."
  ]
};

const HAZE_PACK = {
  claimPrompt: [
    "@{username} The fog truck pulled up. Username reply grabs **{amount} buds**.",
    "@{username} Cloudy courier at your door. Sign with username for **{amount} buds**.",
    "@{username} Drift delivery arrived. Type your username to claim **{amount} buds**.",
    "@{username} Misty stash handoff is live. Username = **{amount} buds**.",
    "@{username} Haze drop spotted. Reply with your username for **{amount} buds**."
  ],
  sparkPrompt: [
    "<@{userId}> Haze mode spark? Reply **yes** to spend **{entryCost} buds** for #{giveawayId}.",
    "<@{userId}> Smoke in the odds? Say **yes** for a **{entryCost} bud** ticket.",
    "<@{userId}> Cloud roll active. Type **yes** to convert **{entryCost} buds**.",
    "<@{userId}> Foggy fortune check. **yes** spends **{entryCost} buds** for entry.",
    "<@{userId}> Drift into the raffle? Reply **yes** for **{entryCost} buds**."
  ],
  sparkSuccess: [
    "Haze locked in. **{entryCost} buds** spent.",
    "Cloud ticket minted for **{entryCost} buds**.",
    "Smoke trail to the raffle complete. Cost: **{entryCost} buds**.",
    "Fog luck engaged. **{entryCost} buds** converted.",
    "Mellow burn successful: **{entryCost} buds**."
  ]
};

const HYPE_PACK = {
  claimPrompt: [
    "@{username} HYPE DROP! Slam your username to claim **{amount} buds**.",
    "@{username} Big stash energy! Username reply secures **{amount} buds**.",
    "@{username} LOUD delivery just landed. Type username for **{amount} buds**.",
    "@{username} Peak hour payout! Sign with username and snag **{amount} buds**.",
    "@{username} Turbo courier on deck. Username = **{amount} buds** now."
  ],
  sparkPrompt: [
    "<@{userId}> HYPE SPARK! Reply **yes** to drop **{entryCost} buds** into giveaway #{giveawayId}.",
    "<@{userId}> Send it? **yes** turns **{entryCost} buds** into one hot ticket.",
    "<@{userId}> Full send raffle mode. Type **yes** for a **{entryCost} bud** entry.",
    "<@{userId}> Big odds energy! Reply **yes** to spend **{entryCost} buds**.",
    "<@{userId}> Jackpot smoke check: **yes** = **{entryCost} buds** for entry."
  ],
  sparkSuccess: [
    "BOOM. **{entryCost} buds** detonated into a ticket.",
    "Hype entry locked! Spent **{entryCost} buds**.",
    "Massive spark. **{entryCost} buds** converted.",
    "You sent it. **{entryCost} buds** burned for raffle power.",
    "Heat check passed. **{entryCost} buds** spent successfully."
  ]
};

const MOOD_BY_SLOT = ["chill", "haze", "hype", "haze", "chill", "hype"];
const PUBLIC_REPLY_TTL_MS = 60_000;

const RECENT_BY_POOL = new Map();

function ephemeral(content) {
  return { content, flags: MessageFlags.Ephemeral };
}

function normalizeText(value) {
  return String(value ?? "").trim().toLowerCase();
}

function pickLine(pool, poolKey = "default") {
  if (!Array.isArray(pool) || pool.length === 0) {
    return "";
  }

  const history = RECENT_BY_POOL.get(poolKey) ?? [];
  const blocked = new Set(history);
  const candidates = [];
  for (let i = 0; i < pool.length; i += 1) {
    if (!blocked.has(i) || blocked.size >= pool.length) {
      candidates.push(i);
    }
  }

  const index = candidates[Math.floor(Math.random() * candidates.length)];
  const nextHistory = [...history, index].slice(-3);
  RECENT_BY_POOL.set(poolKey, nextHistory);
  return pool[index];
}

function renderLine(template, values) {
  let line = template;
  for (const [key, value] of Object.entries(values)) {
    line = line.replaceAll(`{${key}}`, String(value));
  }
  return line;
}

async function replyAndDelete(target, content, ttlMs = PUBLIC_REPLY_TTL_MS) {
  const sent = await target.reply(content).catch(() => null);
  if (!sent) return;
  const timer = setTimeout(() => {
    sent.delete().catch(() => {});
  }, ttlMs);
  timer.unref?.();
}

async function sendAndDelete(channel, payload, ttlMs = PUBLIC_REPLY_TTL_MS) {
  const sent = await channel.send(payload).catch(() => null);
  if (!sent) return null;
  const timer = setTimeout(() => {
    sent.delete().catch(() => {});
  }, ttlMs);
  timer.unref?.();
  return sent;
}

export class InteractiveChatService {
  constructor(client, activityService, giveawayService, config, logger) {
    this.client = client;
    this.activityService = activityService;
    this.giveawayService = giveawayService;
    this.config = config;
    this.logger = logger;

    this.claimTimer = null;
    this.sparkTimer = null;

    // key: "guildId:userId"
    this.pendingClaims = new Map();
    this.pendingSparks = new Map();
    this.lastClaimPromptAt = new Map();
    this.lastSparkPromptAt = new Map();
    this.recentChatByGuild = new Map();
    this.doubleSparkConsumed = new Set();
    this.currentEvent = null;
    this.dialogPacks = {
      chill: CHILL_PACK,
      haze: HAZE_PACK,
      hype: HYPE_PACK
    };
  }

  #getMoodName() {
    const slot = Math.floor(new Date().getHours() / 4); // 0..5
    return MOOD_BY_SLOT[slot] ?? "chill";
  }

  #getMoodPack() {
    const mood = this.#getMoodName();
    return { mood, pack: this.dialogPacks[mood] ?? CHILL_PACK };
  }

  start() {
    const cfg = this.config.activity.interactiveChat;
    if (!cfg?.enabled) {
      this.logger.info("Interactive chat UI disabled");
      return;
    }

    this.claimTimer = setInterval(() => {
      this.dispatchClaimPrompts().catch((error) => {
        this.logger.error("Claim prompt dispatch failed", { error: String(error) });
      });
    }, cfg.claimIntervalSeconds * 1000);

    this.sparkTimer = setInterval(() => {
      this.dispatchSparkPrompts().catch((error) => {
        this.logger.error("Spark prompt dispatch failed", { error: String(error) });
      });
    }, cfg.sparkIntervalSeconds * 1000);

    this.logger.info("Interactive chat UI started", {
      claimIntervalSeconds: cfg.claimIntervalSeconds,
      sparkIntervalSeconds: cfg.sparkIntervalSeconds
    });
  }

  stop() {
    if (this.claimTimer) clearInterval(this.claimTimer);
    if (this.sparkTimer) clearInterval(this.sparkTimer);
    this.claimTimer = null;
    this.sparkTimer = null;
    this.pendingClaims.clear();
    this.pendingSparks.clear();
  }

  async handleMessage(message) {
    if (!message?.guildId || message.author?.bot) {
      return { handled: false };
    }

    this.#trackChatActivity(message.guildId);

    const key = `${message.guildId}:${message.author.id}`;

    const claim = this.pendingClaims.get(key);
    if (claim) {
      return this.#handleClaimReply(message, key, claim);
    }

    const spark = this.pendingSparks.get(key);
    if (spark) {
      return this.#handleSparkReply(message, key, spark);
    }

    return { handled: false };
  }

  async handleInteraction(interaction) {
    if (!interaction?.isButton?.() || !interaction.guildId || interaction.user?.bot) {
      return { handled: false };
    }

    const key = `${interaction.guildId}:${interaction.user.id}`;

    if (interaction.customId === CLAIM_SIGN_BUTTON_ID) {
      const claim = this.pendingClaims.get(key);
      if (!claim || Date.now() > claim.expiresAt) {
        this.pendingClaims.delete(key);
        await interaction.reply(ephemeral("No active bud claim right now.")).catch(() => {});
        return { handled: true };
      }

      const eventKey = `claim-btn:${interaction.guildId}:${interaction.user.id}:${interaction.id}`;
      const result = this.activityService.claimBuds({
        guildId: interaction.guildId,
        userId: interaction.user.id,
        eventKey,
        sourceId: interaction.channelId,
        reason: "Signed and claimed voice buds"
      });

      const promptMsg = claim.promptMessage;
      this.pendingClaims.delete(key);

      if (result.applied) {
        let content = renderLine(pickLine(CLAIM_SUCCESS_REPLIES, "claim_success"), { amount: result.amount });
        if (result.streakBonus > 0) {
          content += `\nStreak bonus: +${result.streakBonus} buds.`;
        }
        await interaction.reply(ephemeral(content)).catch(() => {});
      } else {
        await interaction.reply(ephemeral(pickLine(CLAIM_EMPTY_REPLIES, "claim_empty"))).catch(() => {});
      }

      if (promptMsg) promptMsg.delete().catch(() => {});

      return { handled: true };
    }

    if (interaction.customId === SPARK_PASS_BUTTON_ID) {
      const spark = this.pendingSparks.get(key);
      const promptMsg = spark?.promptMessage;
      this.pendingSparks.delete(key);
      await interaction.reply(ephemeral(pickLine(SPARK_SKIP_REPLIES, "spark_skip"))).catch(() => {});
      if (promptMsg) promptMsg.delete().catch(() => {});
      return { handled: true };
    }

    if (interaction.customId === SPARK_YES_BUTTON_ID) {
      const spark = this.pendingSparks.get(key);
      if (!spark || Date.now() > spark.expiresAt) {
        this.pendingSparks.delete(key);
        await interaction.reply(ephemeral("No active spark prompt right now.")).catch(() => {});
        return { handled: true };
      }

      const promptMsg = spark.promptMessage;
      const result = await this.#completeSpark(interaction, key, spark, `spark-btn:${interaction.guildId}:${interaction.user.id}:${interaction.id}`, true);
      if (promptMsg) promptMsg.delete().catch(() => {});
      return result;
    }

    return { handled: false };
  }

  async dispatchClaimPrompts() {
    const cfg = this.config.activity.interactiveChat;
    const { mood, pack } = this.#getMoodPack();
    const { forfeited, claimables, passive } = this.activityService.rotateClaimRound();

    if (forfeited.length > 0) {
      const forfeitedTotal = forfeited.reduce((sum, item) => sum + item.amount, 0);
      this.logger.info("Unclaimed buds forfeited", { users: forfeited.length, buds: forfeitedTotal });
      for (const row of forfeited) {
        this.activityService.resetClaimStreak(row.guildId, row.userId);
      }
    }

    if (passive.length > 0) {
      const passiveTotal = passive.reduce((sum, item) => sum + item.amount, 0);
      this.logger.info("Passive VC buds credited", { users: passive.length, buds: passiveTotal });
    }

    const groupedByChannel = new Map();
    const now = Date.now();

    for (const row of claimables) {
      const key = `${row.guildId}:${row.userId}`;
      const lastAt = this.lastClaimPromptAt.get(key) ?? 0;
      if (now - lastAt < cfg.claimPromptCooldownSeconds * 1000) {
        continue;
      }
      const routeKey = `${row.guildId}:${row.channelId ?? "auto"}`;
      const group = groupedByChannel.get(routeKey) ?? { guildId: row.guildId, preferredChannelId: row.channelId ?? null, rows: [] };
      group.rows.push(row);
      groupedByChannel.set(routeKey, group);
    }

    for (const [, group] of groupedByChannel.entries()) {
      const { guildId, preferredChannelId, rows } = group;
      const channel = await this.#resolvePromptChannel(guildId, preferredChannelId);
      if (!channel) {
        this.logger.warn("No channel available for claim prompt", { guildId, count: rows.length });
        continue;
      }

      const quietMode = this.#shouldUseQuietMode(guildId, rows.length);
      const mentionList = [];

      for (const row of rows) {
        const member = await channel.guild.members.fetch(row.userId).catch(() => null);
        const expectedUsername = normalizeText(member?.user?.username ?? "");
        const key = `${row.guildId}:${row.userId}`;
        this.lastClaimPromptAt.set(key, now);
        this.pendingClaims.set(key, {
          guildId: row.guildId,
          userId: row.userId,
          channelId: channel.id,
          expectedUsername,
          amount: row.amount,
          expiresAt: Math.min(Date.now() + cfg.claimReplyWindowSeconds * 1000, Date.now() + PUBLIC_REPLY_TTL_MS)
        });

        if (quietMode) {
          mentionList.push(`<@${row.userId}>`);
          continue;
        }

        const claimPrompt = renderLine(pickLine([...CLAIM_PROMPTS, ...pack.claimPrompt], `claim_prompt_${mood}`), {
          username: member?.user?.username ?? row.userId,
          amount: row.amount
        });

        const sentMsg = await sendAndDelete(channel, {
          content: claimPrompt,
          components: [
            new ActionRowBuilder().addComponents(
              new ButtonBuilder().setCustomId(CLAIM_SIGN_BUTTON_ID).setLabel("Sign").setStyle(ButtonStyle.Success)
            )
          ]
        });
        if (sentMsg) {
          const pending = this.pendingClaims.get(key);
          if (pending) pending.promptMessage = sentMsg;
        }
      }

      if (quietMode && mentionList.length > 0) {
        const quietMsg = await sendAndDelete(channel, {
          content: `${mentionList.join(" ")} Quiet mode: distributor stop is here. Tap **Sign** to claim your buds.`,
          components: [
            new ActionRowBuilder().addComponents(
              new ButtonBuilder().setCustomId(CLAIM_SIGN_BUTTON_ID).setLabel("Sign").setStyle(ButtonStyle.Success)
            )
          ]
        });
        if (quietMsg) {
          for (const row of rows) {
            const k = `${row.guildId}:${row.userId}`;
            const pending = this.pendingClaims.get(k);
            if (pending) pending.promptMessage = quietMsg;
          }
        }
      }
    }
  }

  async dispatchSparkPrompts() {
    const cfg = this.config.activity.interactiveChat;
    const { mood, pack } = this.#getMoodPack();
    this.#refreshEventWindow();

    const grouped = this.activityService.getConnectedUsersByGuild();
    const cameraLeaders = this.activityService.consumeCameraLeadersAndReset();
    const now = Date.now();

    for (const [guildId, users] of grouped.entries()) {
      const giveaway = this.giveawayService.getStatus(guildId);
      if (!giveaway) {
        continue;
      }

      const eligible = [];
      for (const user of users) {
        const key = `${guildId}:${user.userId}`;
        const lastAt = this.lastSparkPromptAt.get(key) ?? 0;
        if (now - lastAt < cfg.sparkPromptCooldownSeconds * 1000) {
          continue;
        }

        const entryCost = this.#getSparkCostForUser(guildId, user.userId, giveaway.entry_cost);
        const balance = this.activityService.getBalance(user.userId);
        if (balance < entryCost) {
          continue;
        }

        eligible.push({ userId: user.userId, entryCost, channelId: user.channelId ?? null });
      }

      if (eligible.length === 0) {
        continue;
      }

      const groupedByChannel = new Map();
      for (const row of eligible) {
        const routeKey = `${guildId}:${row.channelId ?? giveaway.channel_id ?? "auto"}`;
        const group = groupedByChannel.get(routeKey) ?? {
          guildId,
          preferredChannelId: row.channelId ?? giveaway.channel_id ?? null,
          rows: []
        };
        group.rows.push(row);
        groupedByChannel.set(routeKey, group);
      }

      let sentAnnouncements = false;
      for (const [, channelGroup] of groupedByChannel.entries()) {
        const channel = await this.#resolvePromptChannel(channelGroup.guildId, channelGroup.preferredChannelId);
        if (!channel) {
          continue;
        }

        if (!sentAnnouncements) {
          const leader = cameraLeaders.get(guildId);
          if (leader) {
            await sendAndDelete(channel, `Camera king/queen this hour: <@${leader.userId}> (${leader.ticks} camera ticks).`);
          }

          if (this.currentEvent?.type === "happy_hour") {
            await sendAndDelete(channel, `Happy Hour live for ${cfg.eventWindowMinutes} min: +10% voice buds while active.`);
          } else if (this.currentEvent?.type === "double_spark") {
            await sendAndDelete(channel, `Double Spark Hour live: first spark per user is discounted.`);
          }
          sentAnnouncements = true;
        }

        const quietMode = this.#shouldUseQuietMode(guildId, channelGroup.rows.length);
        const mentionList = [];

        for (const row of channelGroup.rows) {
          const key = `${guildId}:${row.userId}`;
          this.lastSparkPromptAt.set(key, now);
          this.pendingSparks.set(key, {
            guildId,
            userId: row.userId,
            giveawayId: giveaway.id,
            entryCost: row.entryCost,
            baseEntryCost: giveaway.entry_cost,
            expiresAt: Math.min(Date.now() + cfg.sparkReplyWindowSeconds * 1000, Date.now() + PUBLIC_REPLY_TTL_MS)
          });

          if (quietMode) {
            mentionList.push(`<@${row.userId}>`);
            continue;
          }

          const sparkPrompt = renderLine(pickLine([...SPARK_PROMPTS, ...pack.sparkPrompt], `spark_prompt_${mood}`), {
            userId: row.userId,
            entryCost: row.entryCost,
            giveawayId: giveaway.id
          });

          const sentSparkMsg = await sendAndDelete(channel, {
            content: sparkPrompt,
            components: [
              new ActionRowBuilder().addComponents(
                new ButtonBuilder().setCustomId(SPARK_YES_BUTTON_ID).setLabel("Spark").setStyle(ButtonStyle.Success),
                new ButtonBuilder().setCustomId(SPARK_PASS_BUTTON_ID).setLabel("Pass").setStyle(ButtonStyle.Secondary)
              )
            ]
          });
          if (sentSparkMsg) {
            const pending = this.pendingSparks.get(key);
            if (pending) pending.promptMessage = sentSparkMsg;
          }
        }

        if (quietMode && mentionList.length > 0) {
          const quietSparkMsg = await sendAndDelete(channel, {
            content: `${mentionList.join(" ")} Quiet mode: spark window open. Tap **Spark** or **Pass**.`,
            components: [
              new ActionRowBuilder().addComponents(
                new ButtonBuilder().setCustomId(SPARK_YES_BUTTON_ID).setLabel("Spark").setStyle(ButtonStyle.Success),
                new ButtonBuilder().setCustomId(SPARK_PASS_BUTTON_ID).setLabel("Pass").setStyle(ButtonStyle.Secondary)
              )
            ]
          });
          if (quietSparkMsg) {
            for (const row of channelGroup.rows) {
              const k = `${guildId}:${row.userId}`;
              const pending = this.pendingSparks.get(k);
              if (pending) pending.promptMessage = quietSparkMsg;
            }
          }
        }
      }
    }
  }

  async #handleClaimReply(message, key, claim) {
    if (Date.now() > claim.expiresAt) {
      this.pendingClaims.delete(key);
      this.activityService.resetClaimStreak(message.guildId, message.author.id);
      return { handled: false };
    }

    const text = normalizeText(message.content);
    if (!text) {
      return { handled: true };
    }

    const hasUsername = claim.expectedUsername && text.includes(claim.expectedUsername);
    const hasSignWord = SIGN_PATTERN.test(text);
    if (!hasUsername && !hasSignWord) {
      await replyAndDelete(message, pickLine(CLAIM_RETRY_REPLIES, "claim_retry"));
      return { handled: true };
    }

    const eventKey = `claim:${message.guildId}:${message.author.id}:${message.id}`;
    const result = this.activityService.claimBuds({
      guildId: message.guildId,
      userId: message.author.id,
      eventKey,
      sourceId: message.channelId,
      reason: "Signed and claimed voice buds"
    });

    const promptMsg = claim.promptMessage;
    this.pendingClaims.delete(key);

    if (result.applied) {
      let content = renderLine(pickLine(CLAIM_SUCCESS_REPLIES, "claim_success"), { amount: result.amount });
      if (result.streakBonus > 0) {
        content += `\nStreak bonus unlocked: +${result.streakBonus} buds.`;
      }
      await replyAndDelete(message, content);
    } else {
      await replyAndDelete(message, pickLine(CLAIM_EMPTY_REPLIES, "claim_empty"));
    }

    if (promptMsg) promptMsg.delete().catch(() => {});

    return { handled: true };
  }

  async #handleSparkReply(message, key, spark) {
    if (Date.now() > spark.expiresAt) {
      this.pendingSparks.delete(key);
      return { handled: false };
    }

    const text = normalizeText(message.content);
    if (!text) {
      return { handled: true };
    }

    if (NO_PATTERN.test(text)) {
      const promptMsg = spark.promptMessage;
      this.pendingSparks.delete(key);
      await replyAndDelete(message, pickLine(SPARK_SKIP_REPLIES, "spark_skip"));
      if (promptMsg) promptMsg.delete().catch(() => {});
      return { handled: true };
    }

    if (!YES_PATTERN.test(text)) {
      return { handled: true };
    }

    const promptMsg = spark.promptMessage;
    const result = await this.#completeSpark(message, key, spark, `spark:${message.guildId}:${message.author.id}:${message.id}`, false);
    if (promptMsg) promptMsg.delete().catch(() => {});
    return result;
  }

  async #completeSpark(target, key, spark, eventKey, ephemeral) {
    const { mood, pack } = this.#getMoodPack();

    const result = this.giveawayService.enterGiveaway({
      guildId: spark.guildId,
      userId: spark.userId,
      giveawayId: spark.giveawayId,
      eventKey,
      entryCostOverride: spark.entryCost
    });

    this.pendingSparks.delete(key);

    const reply = async (content) => {
      if (ephemeral) {
        await target.reply({ content, flags: MessageFlags.Ephemeral }).catch(() => {});
      } else {
        await replyAndDelete(target, content);
      }
    };

    if (result.ok) {
      if (this.currentEvent?.type === "double_spark") {
        this.doubleSparkConsumed.add(`${spark.guildId}:${spark.userId}`);
      }
      await reply(
        renderLine(pickLine([...SPARK_SUCCESS_REPLIES, ...pack.sparkSuccess], `spark_success_${mood}`), { entryCost: spark.entryCost })
      );
    } else {
      await reply(renderLine(pickLine(SPARK_FAIL_REPLIES, "spark_fail"), { reason: result.reason }));
    }

    return { handled: true };
  }

  getActiveVoiceBonusMultiplier() {
    if (this.currentEvent?.type === "happy_hour" && Date.now() <= this.currentEvent.endsAt) {
      return this.config.activity.interactiveChat.happyHourBonusMultiplier;
    }

    return 1.0;
  }

  getStatusSummary() {
    const cfg = this.config.activity.interactiveChat;
    const mood = this.#getMoodName();
    const now = Date.now();

    let eventLine = "None";
    if (this.currentEvent && now <= this.currentEvent.endsAt) {
      const secsLeft = Math.round((this.currentEvent.endsAt - now) / 1000);
      const minsLeft = Math.floor(secsLeft / 60);
      const s = secsLeft % 60;
      eventLine = `**${this.currentEvent.type}** — ${minsLeft}m ${s}s remaining`;
    }

    return {
      mood,
      voiceBonusMultiplier: this.getActiveVoiceBonusMultiplier(),
      event: eventLine,
      pendingClaims: this.pendingClaims.size,
      pendingSparks: this.pendingSparks.size,
      config: {
        claimIntervalSeconds: cfg.claimIntervalSeconds,
        sparkIntervalSeconds: cfg.sparkIntervalSeconds,
        claimPromptCooldownSeconds: cfg.claimPromptCooldownSeconds,
        sparkPromptCooldownSeconds: cfg.sparkPromptCooldownSeconds,
        interactiveRatio: cfg.interactiveRatio,
        claimStreakTarget: cfg.claimStreakTarget,
        claimStreakBonusBuds: cfg.claimStreakBonusBuds,
        twoHourStreakBonusBuds: cfg.twoHourStreakBonusBuds,
        happyHourBonusMultiplier: cfg.happyHourBonusMultiplier,
        eventWindowMinutes: cfg.eventWindowMinutes,
        doubleSparkDiscount: cfg.doubleSparkDiscount
      }
    };
  }

  #trackChatActivity(guildId) {
    const windowMs = this.config.activity.interactiveChat.quietChatWindowSeconds * 1000;
    const now = Date.now();
    const existing = this.recentChatByGuild.get(guildId) ?? [];
    const recent = [...existing, now].filter((ts) => now - ts <= windowMs);
    this.recentChatByGuild.set(guildId, recent);
  }

  #shouldUseQuietMode(guildId, vcUsersCount) {
    const cfg = this.config.activity.interactiveChat;
    const now = Date.now();
    const windowMs = cfg.quietChatWindowSeconds * 1000;
    const recent = (this.recentChatByGuild.get(guildId) ?? []).filter((ts) => now - ts <= windowMs);
    this.recentChatByGuild.set(guildId, recent);

    return recent.length >= cfg.quietChatThreshold || vcUsersCount >= cfg.quietVcThreshold;
  }

  #refreshEventWindow() {
    const cfg = this.config.activity.interactiveChat;
    const now = Date.now();

    if (this.currentEvent && now <= this.currentEvent.endsAt) {
      return;
    }

    this.doubleSparkConsumed.clear();

    const startNew = Math.random() < 0.6;
    if (!startNew) {
      this.currentEvent = null;
      return;
    }

    const type = Math.random() < 0.5 ? "happy_hour" : "double_spark";
    this.currentEvent = {
      type,
      startedAt: now,
      endsAt: now + cfg.eventWindowMinutes * 60_000
    };
  }

  #getSparkCostForUser(guildId, userId, baseEntryCost) {
    if (this.currentEvent?.type !== "double_spark" || Date.now() > this.currentEvent.endsAt) {
      return baseEntryCost;
    }

    const key = `${guildId}:${userId}`;
    if (this.doubleSparkConsumed.has(key)) {
      return baseEntryCost;
    }

    return Math.max(1, Math.round(baseEntryCost * this.config.activity.interactiveChat.doubleSparkDiscount));
  }

  async #resolvePromptChannel(guildId, preferredChannelId = null) {
    const configured = this.config.activity.interactiveChat.channelId;
    const candidates = [preferredChannelId, configured].filter(Boolean);

    for (const channelId of candidates) {
      const channel = await this.client.channels.fetch(channelId).catch(() => null);
      if (channel?.isTextBased?.() && channel.guild?.id === guildId) {
        return channel;
      }
    }

    const guild = await this.client.guilds.fetch(guildId).catch(() => null);
    if (!guild) {
      return null;
    }

    // Fallback to first system/public text channel available.
    const candidate = guild.channels.cache.find((ch) => ch.isTextBased?.() && ch.viewable);
    return candidate ?? null;
  }
}
