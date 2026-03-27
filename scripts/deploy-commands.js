import dotenv from "dotenv";
import { REST, Routes } from "discord.js";
import { commandDefinitions } from "../src/commands/definitions.js";

dotenv.config();

const token = process.env.DISCORD_TOKEN;
const clientId = process.env.DISCORD_CLIENT_ID;
const guildId = process.env.DISCORD_GUILD_ID;

if (!token || !clientId) {
  throw new Error("DISCORD_TOKEN and DISCORD_CLIENT_ID are required in .env");
}

const rest = new REST({ version: "10" }).setToken(token);

async function deploy() {
  if (guildId) {
    await rest.put(Routes.applicationGuildCommands(clientId, guildId), { body: commandDefinitions });
    console.log(`Registered ${commandDefinitions.length} guild commands.`);
    return;
  }

  await rest.put(Routes.applicationCommands(clientId), { body: commandDefinitions });
  console.log(`Registered ${commandDefinitions.length} global commands.`);
}

deploy().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
