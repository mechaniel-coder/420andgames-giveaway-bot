import { Client, GatewayIntentBits } from "discord.js";
import dotenv from "dotenv";

dotenv.config();

const token = process.env.DISCORD_TOKEN;
const guildId = process.env.DISCORD_GUILD_ID;
const channelIds = (process.env.VOICE_CHANNEL_IDS ?? "").split(",").map(s => s.trim()).filter(Boolean);

if (!token || !guildId) {
  console.error("Missing DISCORD_TOKEN or DISCORD_GUILD_ID in .env");
  process.exit(1);
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.GuildMembers
  ]
});

client.once("ready", async () => {
  console.log(`Logged in as ${client.user.tag} (${client.user.id})\n`);

  const guild = await client.guilds.fetch(guildId);
  await guild.members.fetch(); // populate cache

  // Check all voice channels, not just monitored ones
  const voiceChannels = guild.channels.cache.filter(c => c.isVoiceBased());

  console.log(`=== Voice Channel Snapshot ===`);
  console.log(`Guild: ${guild.name} (${guild.id})`);
  console.log(`Total voice channels: ${voiceChannels.size}`);
  console.log(`Monitored channel IDs: ${channelIds.length ? channelIds.join(", ") : "(none configured)"}\n`);

  for (const [, channel] of voiceChannels) {
    const monitored = channelIds.includes(channel.id);
    const members = channel.members;
    if (members.size === 0 && !monitored) continue; // skip empty unmonitored channels

    console.log(`--- ${channel.name} (${channel.id}) ${monitored ? "[MONITORED]" : ""} ---`);
    if (members.size === 0) {
      console.log("  (empty)");
    } else {
      for (const [, member] of members) {
        const vs = member.voice;
        const flags = [];
        if (member.user.bot) flags.push("BOT");
        if (vs.selfMute) flags.push("self-muted");
        if (vs.selfDeaf) flags.push("self-deafened");
        if (vs.serverMute) flags.push("server-muted");
        if (vs.serverDeaf) flags.push("server-deafened");
        if (vs.selfVideo) flags.push("camera-on");
        if (vs.streaming) flags.push("streaming");
        if (vs.suppress) flags.push("suppressed");

        const label = flags.length ? ` [${flags.join(", ")}]` : "";
        console.log(`  ${member.user.tag} (${member.id})${label}`);
      }
    }
    console.log();
  }

  client.destroy();
  process.exit(0);
});

client.login(token).catch(err => {
  console.error("Login failed:", err.message);
  process.exit(1);
});
