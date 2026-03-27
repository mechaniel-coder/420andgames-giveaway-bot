import { Client, GatewayIntentBits } from 'discord.js';
import { joinVoiceChannel, VoiceConnectionStatus, entersState, getVoiceConnection } from '@discordjs/voice';
import dotenv from 'dotenv';
dotenv.config();

const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates] });

client.once('ready', async () => {
  console.log('Ready:', client.user.tag);
  const guildId = process.env.DISCORD_GUILD_ID ?? process.env.GUILD_ID;
  const configuredChannels = (process.env.VOICE_CHANNEL_IDS ?? '').split(',').map((part) => part.trim()).filter(Boolean);
  const channelId = process.env.TEST_VOICE_CHANNEL_ID ?? configuredChannels[0] ?? '1459683822173163785';

  if (!guildId) {
    throw new Error('DISCORD_GUILD_ID or GUILD_ID is required');
  }

  const guild = await client.guilds.fetch(guildId);

  const conn = joinVoiceChannel({
    guildId,
    channelId,
    adapterCreator: guild.voiceAdapterCreator,
    selfDeaf: false,
    selfMute: true,
    debug: true,
  });

  conn.on('stateChange', (o, n) => {
    console.log('State:', o.status, '->', n.status);
  });

  conn.on('debug', (msg) => {
    console.log('[debug]', msg);
  });

  try {
    await entersState(conn, VoiceConnectionStatus.Ready, 30_000);
    console.log('SUCCESS: Voice connection ready!');
  } catch (err) {
    console.log('FAILED:', err.message);
  }

  conn.destroy();
  client.destroy();
});

client.login(process.env.DISCORD_TOKEN);
