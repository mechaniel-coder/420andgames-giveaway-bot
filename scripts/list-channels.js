import "dotenv/config";
import { Client, GatewayIntentBits, ChannelType } from "discord.js";

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

client.once("ready", async () => {
  const guildId = process.env.DISCORD_GUILD_ID ?? process.env.GUILD_ID;
  if (!guildId) {
    throw new Error("DISCORD_GUILD_ID or GUILD_ID is required.");
  }

  const guild = await client.guilds.fetch(guildId);
  const channels = await guild.channels.fetch();

  // Group by category
  const categories = new Map();
  const noCat = [];

  for (const [id, ch] of channels) {
    if (!ch) continue;
    if (ch.type === ChannelType.GuildCategory) {
      if (!categories.has(id)) categories.set(id, { name: ch.name, position: ch.rawPosition, children: [] });
    }
  }

  for (const [id, ch] of channels) {
    if (!ch || ch.type === ChannelType.GuildCategory) continue;
    const typeName =
      ch.type === ChannelType.GuildText ? "TEXT" :
      ch.type === ChannelType.GuildVoice ? "VOICE" :
      ch.type === ChannelType.GuildStageVoice ? "STAGE" :
      ch.type === ChannelType.GuildAnnouncement ? "ANNOUNCE" :
      ch.type === ChannelType.GuildForum ? "FORUM" :
      String(ch.type);

    const entry = { name: ch.name, id, type: typeName, position: ch.rawPosition };

    if (ch.parentId && categories.has(ch.parentId)) {
      categories.get(ch.parentId).children.push(entry);
    } else {
      noCat.push(entry);
    }
  }

  // Sort and print
  const sortedCats = [...categories.entries()].sort((a, b) => a[1].position - b[1].position);

  if (noCat.length) {
    console.log("\n── (No Category) ──");
    noCat.sort((a, b) => a.position - b.position);
    for (const ch of noCat) {
      console.log(`  ${ch.type.padEnd(8)} #${ch.name.padEnd(35)} ${ch.id}`);
    }
  }

  for (const [catId, cat] of sortedCats) {
    console.log(`\n── ${cat.name} (${catId}) ──`);
    cat.children.sort((a, b) => a.position - b.position);
    for (const ch of cat.children) {
      console.log(`  ${ch.type.padEnd(8)} #${ch.name.padEnd(35)} ${ch.id}`);
    }
  }

  client.destroy();
});

client.login(process.env.DISCORD_TOKEN);

client.login(process.env.DISCORD_TOKEN);
