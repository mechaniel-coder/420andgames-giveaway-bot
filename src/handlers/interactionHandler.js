import { MessageFlags } from "discord.js";

function ephemeral(content) {
  return { content, flags: MessageFlags.Ephemeral };
}

function hasAdminPermission(interaction, config) {
  if (!interaction.inGuild() || !interaction.member) {
    return false;
  }

  if (config.adminRoleId) {
    return interaction.member.roles?.cache?.has(config.adminRoleId) ?? false;
  }

  return interaction.memberPermissions?.has("ManageGuild") ?? false;
}

function formatWinners(winners) {
  if (!winners || winners.length === 0) {
    return "No winners (no valid entries).";
  }

  return winners.map((winner, index) => `${index + 1}. <@${winner}>`).join("\n");
}

export function registerInteractionHandler(client, services, config, logger) {
  client.on("interactionCreate", async (interaction) => {
    const { giveawayService, db, interactiveChatService, keepAliveService } = services;

    if (interaction.isButton()) {
      // Try keep-alive handler first
      if (keepAliveService) {
        const kaResult = await keepAliveService.handleInteraction(interaction);
        if (kaResult.handled) return;
      }
      const result = await interactiveChatService.handleInteraction(interaction);
      if (result.handled) {
        return;
      }
      return;
    }

    if (!interaction.isChatInputCommand()) {
      return;
    }

    try {
      switch (interaction.commandName) {
        case "giveaway-start": {
          if (!hasAdminPermission(interaction, config)) {
            await interaction.reply(ephemeral("You do not have permission to start giveaways."));
            return;
          }

          const title = interaction.options.getString("title", true);
          const durationMinutes = interaction.options.getInteger("duration-minutes", true);
          const entryCost = interaction.options.getInteger("entry-cost") ?? 600;
          const winners = interaction.options.getInteger("winners") ?? 1;

          const result = giveawayService.startGiveaway({
            guildId: interaction.guildId,
            channelId: interaction.channelId,
            title,
            durationMinutes,
            entryCost,
            maxWinners: winners,
            createdBy: interaction.user.id
          });

          if (!result.ok) {
            await interaction.reply(ephemeral(result.reason));
            return;
          }

          await interaction.reply(
            `Giveaway #${result.giveaway.id} started: **${result.giveaway.title}**\n` +
              `Entry cost: ${result.giveaway.entry_cost} buds per ticket | Winners: ${result.giveaway.max_winners} | Ends: <t:${Math.floor(
                new Date(result.giveaway.ends_at).getTime() / 1000
              )}:R>`
          );
          return;
        }

        case "giveaway-status": {
          const active = giveawayService.getStatus(interaction.guildId);
          if (!active) {
            await interaction.reply(ephemeral("No active giveaway right now."));
            return;
          }

          await interaction.reply(
            `Active giveaway #${active.id}: **${active.title}**\n` +
              `Entry cost: ${active.entry_cost} buds per ticket | Winners: ${active.max_winners} | Ends: <t:${Math.floor(
                new Date(active.ends_at).getTime() / 1000
              )}:R>`
          );
          return;
        }

        case "giveaway-enter": {
          const giveawayId = interaction.options.getInteger("id");
          const result = giveawayService.enterGiveaway({
            guildId: interaction.guildId,
            giveawayId,
            userId: interaction.user.id,
            eventKey: `interaction:${interaction.id}`
          });

          if (!result.ok) {
            await interaction.reply(ephemeral(result.reason));
            return;
          }

          if (result.duplicate) {
            await interaction.reply(ephemeral("This interaction was already processed."));
            return;
          }

          const balance = db.getTicketBalance(interaction.user.id);
          await interaction.reply(
            `Entry accepted for giveaway #${result.giveaway.id}. Current bud balance: **${balance}** buds.`
          );
          return;
        }

        case "giveaway-end": {
          if (!hasAdminPermission(interaction, config)) {
            await interaction.reply(ephemeral("You do not have permission to end giveaways."));
            return;
          }

          const giveawayId = interaction.options.getInteger("id");
          const result = giveawayService.endGiveawayNow({ guildId: interaction.guildId, giveawayId });

          if (!result.ok) {
            await interaction.reply(ephemeral(result.reason));
            return;
          }

          await interaction.reply(
            `Giveaway #${result.giveaway.id} ended.\\nWinners:\\n${formatWinners(result.winners)}`
          );
          return;
        }

        case "giveaway-reroll": {
          if (!hasAdminPermission(interaction, config)) {
            await interaction.reply(ephemeral("You do not have permission to reroll giveaways."));
            return;
          }

          const id = interaction.options.getInteger("id", true);
          const winners = interaction.options.getInteger("winners") ?? 1;
          const result = giveawayService.reroll({ giveawayId: id, count: winners });

          if (!result.ok) {
            await interaction.reply(ephemeral(result.reason));
            return;
          }

          await interaction.reply(
            `Reroll for giveaway #${id}:\\n${formatWinners(result.winners)}`
          );
          return;
        }

        case "my-buds": {
          const balance = db.getTicketBalance(interaction.user.id);
          const activeGiveaway = giveawayService.getStatus(interaction.guildId);
          const costPerBlunt = activeGiveaway?.entry_cost ?? config.giveaway?.defaultEntryCost ?? 600;
          const blunts = Math.floor(balance / costPerBlunt);
          const bluntWord = blunts === 1 ? "blunt" : "blunts";
          await interaction.reply({
            content: `You have **${balance}** buds. (${blunts} ${bluntWord} worth — ${costPerBlunt} buds rolls 1 blunt 🌿)`,
            flags: MessageFlags.Ephemeral
          });
          return;
        }

        case "my-activity": {
          const activity = db.getRecentActivity(interaction.user.id, 8);
          if (activity.length === 0) {
            await interaction.reply(ephemeral("No bud activity found yet."));
            return;
          }

          const lines = activity.map((row) => {
            const sign = row.amount > 0 ? "+" : "";
            return `${sign}${row.amount} | ${row.reason} | <t:${Math.floor(new Date(row.created_at).getTime() / 1000)}:R>`;
          });

          await interaction.reply({
            content: `Recent activity:\n${lines.join("\\n")}`,
            flags: MessageFlags.Ephemeral
          });
          return;
        }

        case "chat-status": {
          if (!hasAdminPermission(interaction, config)) {
            await interaction.reply(ephemeral("You do not have permission to view this."));
            return;
          }

          const s = interactiveChatService.getStatusSummary();
          const cfg = s.config;
          const lines = [
            `**Mood:** ${s.mood}  |  **Voice bonus:** ×${s.voiceBonusMultiplier.toFixed(2)}`,
            `**Active event:** ${s.event}`,
            `**Pending claims:** ${s.pendingClaims}  |  **Pending sparks:** ${s.pendingSparks}`,
            ``,
            `**Config:**`,
            `• Claim prompt every **${cfg.claimIntervalSeconds}s** | per-user cooldown **${cfg.claimPromptCooldownSeconds}s**`,
            `• Spark prompt every **${cfg.sparkIntervalSeconds}s** | per-user cooldown **${cfg.sparkPromptCooldownSeconds}s**`,
            `• Interactive ratio: **${Math.round(cfg.interactiveRatio * 100)}%** (rest is passive)`,
            `• Claim streak bonus: **+${cfg.claimStreakBonusBuds} buds** every **${cfg.claimStreakTarget}** claims`,
            `• 2-hour VC streak bonus: **+${cfg.twoHourStreakBonusBuds} buds**`,
            `• Happy hour multiplier: **×${cfg.happyHourBonusMultiplier}**  |  Double spark discount: **${Math.round(cfg.doubleSparkDiscount * 100)}%**`,
            `• Event window: **${cfg.eventWindowMinutes} min**`
          ];

          await interaction.reply({ content: lines.join("\n"), flags: MessageFlags.Ephemeral });
          return;
        }

        default:
          return;
      }
    } catch (error) {
      logger.error("Interaction handler error", { error: String(error), command: interaction.commandName });
      const message = "Unexpected error while handling this command.";
      if (interaction.deferred || interaction.replied) {
        await interaction.followUp(ephemeral(message)).catch(() => {});
      } else {
        await interaction.reply(ephemeral(message)).catch(() => {});
      }
    }
  });
}
