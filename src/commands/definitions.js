import { SlashCommandBuilder } from "discord.js";

export const commandDefinitions = [
  new SlashCommandBuilder()
    .setName("giveaway-start")
    .setDescription("Start a manual giveaway")
    .addStringOption((option) => option.setName("title").setDescription("Giveaway title").setRequired(true))
    .addIntegerOption((option) =>
      option.setName("duration-minutes").setDescription("Duration in minutes").setRequired(true).setMinValue(1).setMaxValue(10080)
    )
    .addIntegerOption((option) =>
      option.setName("entry-cost").setDescription("Buds per entry (default: 600)").setRequired(false).setMinValue(1).setMaxValue(100000)
    )
    .addIntegerOption((option) =>
      option.setName("winners").setDescription("Number of winners").setRequired(false).setMinValue(1).setMaxValue(25)
    ),
  new SlashCommandBuilder()
    .setName("giveaway-end")
    .setDescription("End an active giveaway now")
    .addIntegerOption((option) => option.setName("id").setDescription("Giveaway ID").setRequired(false)),
  new SlashCommandBuilder()
    .setName("giveaway-reroll")
    .setDescription("Reroll winners for an ended giveaway")
    .addIntegerOption((option) => option.setName("id").setDescription("Giveaway ID").setRequired(true))
    .addIntegerOption((option) =>
      option.setName("winners").setDescription("Number of additional winners").setRequired(false).setMinValue(1).setMaxValue(25)
    ),
  new SlashCommandBuilder().setName("giveaway-status").setDescription("Show current giveaway status"),
  new SlashCommandBuilder()
    .setName("giveaway-enter")
    .setDescription("Manually enter the active giveaway (buds are normally auto-entered)")
    .addIntegerOption((option) => option.setName("id").setDescription("Giveaway ID").setRequired(false)),
  new SlashCommandBuilder().setName("my-buds").setDescription("Show your bud balance"),
  new SlashCommandBuilder().setName("my-activity").setDescription("Show your recent bud activity"),
  new SlashCommandBuilder().setName("chat-status").setDescription("(Admin) Show current interactive chat event, mood, and config")
].map((command) => command.toJSON());
