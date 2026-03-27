import dotenv from "dotenv";
import { VoiceConnectionStatus, entersState, joinVoiceChannel } from "@discordjs/voice";
import { Client, GatewayIntentBits, PermissionsBitField } from "discord.js";

dotenv.config();

const READY_TIMEOUT_MS = 20_000;
const VOICE_TIMEOUT_MS = parsePositiveInt(process.env.DIAG_TIMEOUT_SECONDS, 20) * 1000;
const token = process.env.DIAG_DISCORD_TOKEN?.trim() || process.env.DISCORD_TOKEN?.trim();
const guildId = process.env.DIAG_GUILD_ID?.trim() || process.env.DISCORD_GUILD_ID?.trim();
const channelId = resolveChannelId();

if (!token) {
  throw new Error("DIAG_DISCORD_TOKEN or DISCORD_TOKEN is required.");
}

if (!guildId) {
  throw new Error("DIAG_GUILD_ID or DISCORD_GUILD_ID is required.");
}

if (!channelId) {
  throw new Error("DIAG_VOICE_CHANNEL_ID or VOICE_CHANNEL_IDS is required.");
}

const summary = {
  payloadsSent: [],
  rawVoiceStateSelf: 0,
  rawVoiceStateOther: 0,
  rawVoiceServerUpdate: 0,
  adapterVoiceStateUpdate: 0,
  adapterVoiceServerUpdate: 0,
  states: [],
  readyReached: false,
  finalStatus: null,
  sessionIds: [],
  endpoints: []
};

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates]
});

let connection = null;

function parsePositiveInt(value, fallback) {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function resolveChannelId() {
  const explicit = process.env.DIAG_VOICE_CHANNEL_ID?.trim();
  if (explicit) {
    return explicit;
  }

  const configured = (process.env.VOICE_CHANNEL_IDS ?? "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);

  return configured[0] ?? "";
}

function log(message, meta) {
  if (meta) {
    console.log(`[voice-diag] ${message}`, meta);
    return;
  }

  console.log(`[voice-diag] ${message}`);
}

function getPermissions(channel, userId) {
  if (!userId) {
    return { viewChannel: false, connect: false, speak: false };
  }

  const permissions = channel.permissionsFor(userId);
  return {
    viewChannel: permissions?.has(PermissionsBitField.Flags.ViewChannel) ?? false,
    connect: permissions?.has(PermissionsBitField.Flags.Connect) ?? false,
    speak: permissions?.has(PermissionsBitField.Flags.Speak) ?? false
  };
}

function pushUnique(list, value) {
  if (value && !list.includes(value)) {
    list.push(value);
  }
}

function printDiagnosis(channelPermissions) {
  log("Summary", {
    payloadsSent: summary.payloadsSent,
    rawVoiceStateSelf: summary.rawVoiceStateSelf,
    rawVoiceStateOther: summary.rawVoiceStateOther,
    rawVoiceServerUpdate: summary.rawVoiceServerUpdate,
    adapterVoiceStateUpdate: summary.adapterVoiceStateUpdate,
    adapterVoiceServerUpdate: summary.adapterVoiceServerUpdate,
    states: summary.states,
    readyReached: summary.readyReached,
    finalStatus: summary.finalStatus,
    sessionIds: summary.sessionIds,
    endpoints: summary.endpoints,
    permissions: channelPermissions
  });

  if (!channelPermissions.viewChannel || !channelPermissions.connect) {
    log("Diagnosis: bot is missing required channel permissions.");
    return;
  }

  if (summary.payloadsSent.length === 0) {
    log("Diagnosis: voice join payload was never sent to Discord.");
    return;
  }

  if (summary.rawVoiceStateSelf === 0) {
    log("Diagnosis: Discord never sent a self VOICE_STATE_UPDATE back to this client.");
    return;
  }

  if (summary.rawVoiceServerUpdate === 0) {
    log("Diagnosis: Discord never sent VOICE_SERVER_UPDATE, so the voice server handshake never started.");
    return;
  }

  if (summary.adapterVoiceStateUpdate === 0 || summary.adapterVoiceServerUpdate === 0) {
    log("Diagnosis: gateway events arrived, but the adapter did not receive both required callbacks.");
    return;
  }

  if (summary.readyReached) {
    log("Diagnosis: voice connection reached ready state successfully.");
    return;
  }

  if (summary.states.includes("connecting") && summary.states.includes("signalling")) {
    log("Diagnosis: gateway handshake completed, but the connection fell back before ready. This usually points to voice transport or environment issues on the host machine/network.");
    return;
  }

  log("Diagnosis: voice connection did not reach ready, but the failure pattern was incomplete. Review the summary for the last observed stage.");
}

async function main() {
  log("Starting voice diagnostic", { guildId, channelId, timeoutMs: VOICE_TIMEOUT_MS });

  client.on("raw", (packet) => {
    if (packet.t !== "VOICE_STATE_UPDATE" && packet.t !== "VOICE_SERVER_UPDATE") {
      return;
    }

    const data = packet.d ?? {};
    const isSelf = data.user_id === client.user?.id;

    if (packet.t === "VOICE_STATE_UPDATE") {
      if (isSelf) {
        summary.rawVoiceStateSelf += 1;
        pushUnique(summary.sessionIds, data.session_id ?? null);
      } else {
        summary.rawVoiceStateOther += 1;
      }
    }

    if (packet.t === "VOICE_SERVER_UPDATE") {
      summary.rawVoiceServerUpdate += 1;
      pushUnique(summary.endpoints, data.endpoint ?? null);
    }

    log(`Gateway ${packet.t}`, {
      isSelf,
      channelId: data.channel_id ?? null,
      sessionId: data.session_id ?? null,
      endpoint: data.endpoint ?? null,
      tokenPresent: Boolean(data.token)
    });
  });

  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(`Timed out waiting for ready after ${READY_TIMEOUT_MS}ms.`)), READY_TIMEOUT_MS);

    client.once("ready", () => {
      clearTimeout(timeout);
      resolve();
    });

    client.once("error", (error) => {
      clearTimeout(timeout);
      reject(error);
    });

    client.login(token).catch(reject);
  });

  log("Client ready", { tag: client.user?.tag, id: client.user?.id });

  const channel = await client.channels.fetch(channelId).catch(() => null);
  if (!channel || !channel.isVoiceBased() || !channel.guild) {
    throw new Error(`Voice channel ${channelId} is not reachable as a voice channel.`);
  }

  const permissions = getPermissions(channel, client.user?.id);
  log("Channel permissions", permissions);

  const adapterCreator = channel.guild.voiceAdapterCreator;
  connection = joinVoiceChannel({
    channelId: channel.id,
    guildId: channel.guild.id,
    adapterCreator: (methods) => {
      const adapter = adapterCreator({
        onVoiceStateUpdate: (data) => {
          summary.adapterVoiceStateUpdate += 1;
          pushUnique(summary.sessionIds, data.session_id ?? null);
          log("Adapter VOICE_STATE_UPDATE", {
            channelId: data.channel_id ?? null,
            sessionId: data.session_id ?? null
          });
          methods.onVoiceStateUpdate(data);
        },
        onVoiceServerUpdate: (data) => {
          summary.adapterVoiceServerUpdate += 1;
          pushUnique(summary.endpoints, data.endpoint ?? null);
          log("Adapter VOICE_SERVER_UPDATE", {
            endpoint: data.endpoint ?? null,
            tokenPresent: Boolean(data.token)
          });
          methods.onVoiceServerUpdate(data);
        },
        destroy: () => {
          log("Adapter destroy callback");
          methods.destroy();
        }
      });

      return {
        sendPayload: (payload) => {
          const accepted = adapter.sendPayload(payload);
          summary.payloadsSent.push({ op: payload.op, channelId: payload.d?.channel_id ?? null, accepted });
          log("Adapter sendPayload", { op: payload.op, channelId: payload.d?.channel_id ?? null, accepted });
          return accepted;
        },
        destroy: () => {
          log("Adapter destroy");
          adapter.destroy();
        }
      };
    },
    group: "voice-diagnostic",
    selfDeaf: true,
    selfMute: true
  });

  connection.on("stateChange", (oldState, newState) => {
    summary.finalStatus = newState.status;
    summary.states.push(newState.status);
    log("Connection state change", { oldStatus: oldState.status, newStatus: newState.status });
  });

  connection.on("debug", (message) => {
    log("Connection debug", { message });
  });

  connection.on("error", (error) => {
    log("Connection error", { error: String(error) });
  });

  try {
    await entersState(connection, VoiceConnectionStatus.Ready, VOICE_TIMEOUT_MS);
    summary.readyReached = true;
    summary.finalStatus = VoiceConnectionStatus.Ready;
    log("Voice connection reached ready state");
  } catch (error) {
    summary.finalStatus = connection.state.status;
    log("Voice connection did not reach ready", {
      error: String(error),
      status: connection.state.status
    });
  } finally {
    printDiagnosis(permissions);
  }
}

main()
  .catch((error) => {
    console.error("[voice-diag] Fatal error", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (connection) {
      try {
        connection.destroy();
      } catch {
        // Ignore repeated destroy calls.
      }
    }

    try {
      client.destroy();
    } catch {
      // Ignore client cleanup errors.
    }
  });
