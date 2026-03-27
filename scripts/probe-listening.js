import dotenv from "dotenv";
import { EndBehaviorType, VoiceConnectionStatus, entersState, joinVoiceChannel } from "@discordjs/voice";
import { Client, GatewayIntentBits, PermissionsBitField } from "discord.js";

dotenv.config();

const READY_TIMEOUT_MS = 20_000;
const JOIN_TIMEOUT_MS = 20_000;
const DEFAULT_OBSERVE_SECONDS = 60;
const OBSERVE_SECONDS = parsePositiveInt(process.env.PROBE_OBSERVE_SECONDS, DEFAULT_OBSERVE_SECONDS);

function splitList(value) {
  return (value ?? "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
}

function parsePositiveInt(value, fallback) {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function log(message, meta) {
  if (meta) {
    console.log(`[probe] ${message}`, meta);
    return;
  }

  console.log(`[probe] ${message}`);
}

function getPermissionSnapshot(channel, userId) {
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

async function loginWorker(worker, summary) {
  worker.client = new Client({
    intents: worker.kind === "main"
      ? [
          GatewayIntentBits.Guilds,
          GatewayIntentBits.GuildVoiceStates,
          GatewayIntentBits.GuildMessages,
          GatewayIntentBits.MessageContent
        ]
      : [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates]
  });

  const client = worker.client;
  client.on("error", (error) => {
    log(`Client error from ${worker.label}`, { error: String(error) });
  });

  wireMainEventProbe(worker, summary);

  const readyPromise = new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      reject(new Error(`Timed out waiting for ready after ${READY_TIMEOUT_MS}ms.`));
    }, READY_TIMEOUT_MS);

    client.once("ready", () => {
      clearTimeout(timeout);
      resolve();
    });
  });

  await client.login(worker.token);
  await readyPromise;

  worker.ready = true;
  worker.userTag = client.user?.tag ?? "unknown";
  worker.userId = client.user?.id ?? null;

  log(`Ready: ${worker.label}`, { tag: worker.userTag, id: worker.userId });
}

function wireMainEventProbe(worker, summary) {
  if (worker.kind !== "main") {
    return;
  }

  worker.client.on("messageCreate", (message) => {
    if (!message.guild || message.author?.bot) {
      return;
    }

    summary.messageEvents += 1;
    log("messageCreate detected", {
      guildId: message.guild.id,
      channelId: message.channelId,
      authorId: message.author.id,
      messageId: message.id
    });
  });

  worker.client.on("interactionCreate", (interaction) => {
    if (!interaction.isChatInputCommand()) {
      return;
    }

    summary.chatCommandEvents += 1;
    log("interactionCreate detected", {
      guildId: interaction.guildId,
      channelId: interaction.channelId,
      userId: interaction.user.id,
      commandName: interaction.commandName,
      interactionId: interaction.id
    });
  });
}

async function fetchGuildForWorker(worker, guildId) {
  if (!guildId) {
    return null;
  }

  const guild = await worker.client.guilds.fetch(guildId).catch(() => null);
  worker.guildAccess = Boolean(guild);
  log(`Guild access ${worker.label}: ${worker.guildAccess ? "ok" : "failed"}`, { guildId });
  return guild;
}

async function resolveChannels(workers, voiceChannelIds, explicitGuildId) {
  const resolvedChannels = [];

  for (const channelId of voiceChannelIds) {
    let resolved = null;

    for (const worker of workers) {
      const channel = await worker.client.channels.fetch(channelId).catch(() => null);
      if (!channel) {
        continue;
      }
      if (!channel.isVoiceBased()) {
        resolved = {
          channelId,
          ok: false,
          reason: "not-voice-channel"
        };
        break;
      }

      resolved = {
        channelId,
        ok: true,
        guildId: channel.guild?.id ?? null,
        channelName: channel.name,
        resolvedBy: worker.label,
        channel
      };
      break;
    }

    if (!resolved) {
      resolved = {
        channelId,
        ok: false,
        reason: "unreachable"
      };
    }

    if (resolved.ok && explicitGuildId && resolved.guildId !== explicitGuildId) {
      resolved.ok = false;
      resolved.reason = `channel-guild-mismatch:${resolved.guildId}`;
    }

    log(`Channel ${channelId}: ${resolved.ok ? "ok" : "failed"}`, resolved.ok
      ? { guildId: resolved.guildId, channelName: resolved.channelName, resolvedBy: resolved.resolvedBy }
      : { reason: resolved.reason });
    resolvedChannels.push(resolved);
  }

  return resolvedChannels;
}

async function getEligibleWorkersForGuild(workers, guildId) {
  const eligible = [];

  for (const worker of workers) {
    const guild = await worker.client.guilds.fetch(guildId).catch(() => null);
    if (guild) {
      eligible.push(worker);
    }
  }

  return eligible.sort((left, right) => left.label.localeCompare(right.label));
}

function groupResolvedChannelsByGuild(resolvedChannels) {
  const grouped = new Map();

  for (const item of resolvedChannels) {
    if (!item.ok || !item.guildId) {
      continue;
    }

    const list = grouped.get(item.guildId) ?? [];
    list.push(item);
    grouped.set(item.guildId, list);
  }

  return grouped;
}

async function assignChannelsToWorkers(channels, workers) {
  const assignments = [];
  const uncovered = [];
  const sortedChannels = [...channels].sort((left, right) => left.channelId.localeCompare(right.channelId));
  const candidatesByChannel = [];

  for (const channelInfo of sortedChannels) {
    const candidates = [];

    for (const worker of workers) {
      const channel = await worker.client.channels.fetch(channelInfo.channelId).catch(() => null);
      if (!channel || !channel.guild || !channel.isVoiceBased()) {
        continue;
      }

      const permissions = getPermissionSnapshot(channel, worker.client.user?.id);
      if (!permissions.viewChannel || !permissions.connect) {
        continue;
      }

      candidates.push({ worker, channel, permissions });
    }

    if (candidates.length === 0) {
      uncovered.push({
        channelId: channelInfo.channelId,
        channelName: channelInfo.channelName,
        reason: "no-accessible-worker"
      });
      continue;
    }

    candidatesByChannel.push({
      channelId: channelInfo.channelId,
      channelName: channelInfo.channelName,
      candidates
    });
  }

  candidatesByChannel.sort((left, right) => {
    if (left.candidates.length !== right.candidates.length) {
      return left.candidates.length - right.candidates.length;
    }

    return left.channelId.localeCompare(right.channelId);
  });

  const usedWorkers = new Set();

  for (const channelCandidate of candidatesByChannel) {
    const candidate = channelCandidate.candidates.find((entry) => !usedWorkers.has(entry.worker.label));
    if (!candidate) {
      uncovered.push({
        channelId: channelCandidate.channelId,
        channelName: channelCandidate.channelName,
        reason: "no-free-worker"
      });
      continue;
    }

    usedWorkers.add(candidate.worker.label);
    assignments.push({
      worker: candidate.worker,
      channelInfo: {
        channelId: candidate.channel.id,
        channelName: candidate.channel.name,
        channel: candidate.channel,
        permissions: candidate.permissions
      }
    });
  }

  return { assignments, uncovered };
}

async function connectAssignment(assignment, speakingCounters) {
  const { worker, channelInfo } = assignment;
  const channel = channelInfo.channel ?? await worker.client.channels.fetch(channelInfo.channelId).catch(() => null);
  if (!channel || !channel.guild || !channel.isVoiceBased()) {
    return {
      ok: false,
      worker: worker.label,
      channelId: channelInfo.channelId,
      channelName: channelInfo.channelName ?? "unknown",
      reason: "channel-unreachable-for-worker"
    };
  }

  const permissions = channelInfo.permissions ?? getPermissionSnapshot(channel, worker.client.user?.id);

  log(`Permissions ${worker.label} -> ${channel.id}`, permissions);

  if (!permissions.viewChannel || !permissions.connect) {
    return {
      ok: false,
      worker: worker.label,
      channelId: channel.id,
      channelName: channel.name,
      reason: "missing-permissions",
      permissions
    };
  }

  const connection = joinVoiceChannel({
    channelId: channel.id,
    guildId: channel.guild.id,
    adapterCreator: channel.guild.voiceAdapterCreator,
    group: `probe:${worker.label}`,
    selfDeaf: true,
    selfMute: true
  });

  await entersState(connection, VoiceConnectionStatus.Ready, JOIN_TIMEOUT_MS);

  const receiver = connection.receiver;
  receiver.speaking.on("start", (userId) => {
    speakingCounters.starts += 1;
    log(`Speaking start detected on ${channel.name}`, { worker: worker.label, userId, channelId: channel.id });

    const stream = receiver.subscribe(userId, {
      end: {
        behavior: EndBehaviorType.AfterSilence,
        duration: 100
      }
    });

    stream.on("error", (error) => {
      log(`Voice stream error on ${channel.name}`, { worker: worker.label, userId, error: String(error) });
    });
  });

  receiver.speaking.on("end", (userId) => {
    speakingCounters.ends += 1;
    log(`Speaking end detected on ${channel.name}`, { worker: worker.label, userId, channelId: channel.id });
  });

  return {
    ok: true,
    worker: worker.label,
    channelId: channel.id,
    channelName: channel.name,
    permissions,
    connection
  };
}

async function main() {
  const mainToken = process.env.DISCORD_TOKEN;
  if (!mainToken) {
    throw new Error("DISCORD_TOKEN is required.");
  }

  const monitorTokens = splitList(process.env.MONITOR_BOT_TOKENS);
  const voiceChannelIds = splitList(process.env.VOICE_CHANNEL_IDS);
  const explicitGuildId = process.env.DISCORD_GUILD_ID?.trim() || null;

  const workers = [
    { label: "main", token: mainToken, kind: "main", client: null, ready: false },
    ...monitorTokens.map((token, index) => ({
      label: `monitor-${index + 1}`,
      token,
      kind: "monitor",
      client: null,
      ready: false
    }))
  ];

  const connections = [];
  const summary = {
    loginFailures: 0,
    channelFailures: 0,
    connectionFailures: 0,
    uncoveredChannels: 0,
    messageEvents: 0,
    chatCommandEvents: 0,
    speakingStarts: 0,
    speakingEnds: 0
  };

  log("Starting listening probe", {
    workers: workers.map((worker) => worker.label),
    voiceChannelIds,
    explicitGuildId,
    observeSeconds: OBSERVE_SECONDS
  });

  try {
    for (const worker of workers) {
      try {
        await loginWorker(worker, summary);
      } catch (error) {
        summary.loginFailures += 1;
        log(`Login failed for ${worker.label}`, { error: String(error) });
      }
    }

    const readyWorkers = workers.filter((worker) => worker.ready);
    if (readyWorkers.length === 0) {
      throw new Error("No clients reached ready state.");
    }

    for (const worker of readyWorkers) {
      await fetchGuildForWorker(worker, explicitGuildId);
    }

    if (voiceChannelIds.length === 0) {
      log("VOICE_CHANNEL_IDS is empty. Probe verified login only.");
    } else {
      const resolvedChannels = await resolveChannels(readyWorkers, voiceChannelIds, explicitGuildId);
      summary.channelFailures = resolvedChannels.filter((item) => !item.ok).length;

      const grouped = groupResolvedChannelsByGuild(resolvedChannels);

      for (const [guildId, channels] of grouped.entries()) {
        const eligibleWorkers = await getEligibleWorkersForGuild(readyWorkers, guildId);
        const { assignments, uncovered } = await assignChannelsToWorkers(channels, eligibleWorkers);

        if (uncovered.length > 0) {
          summary.uncoveredChannels += uncovered.length;
          log(`Uncovered channels for guild ${guildId}`, {
            uncovered: uncovered.map((item) => ({ channelId: item.channelId, channelName: item.channelName }))
          });
        }

        for (const assignment of assignments) {
          try {
            const result = await connectAssignment(assignment, summary);
            if (!result.ok) {
              summary.connectionFailures += 1;
              log(`Voice join failed for ${result.worker}`, result);
              continue;
            }

            connections.push(result.connection);
            log(`Voice join ready for ${result.worker}`, {
              channelId: result.channelId,
              channelName: result.channelName
            });
          } catch (error) {
            summary.connectionFailures += 1;
            log(`Voice join exception for ${assignment.worker.label}`, {
              channelId: assignment.channelInfo.channelId,
              error: String(error)
            });
          }
        }
      }

      if (connections.length > 0) {
        log(`Observing text, command, and speaking events for ${OBSERVE_SECONDS} seconds`);
        await new Promise((resolve) => setTimeout(resolve, OBSERVE_SECONDS * 1000));
      } else {
        log(`Observing text and command events for ${OBSERVE_SECONDS} seconds`);
        await new Promise((resolve) => setTimeout(resolve, OBSERVE_SECONDS * 1000));
      }
    }
  } finally {
    for (const connection of connections) {
      try {
        connection.destroy();
      } catch {
        // Ignore repeated destroy calls.
      }
    }

    await Promise.all(
      workers
        .filter((worker) => worker.client)
        .map(async (worker) => {
          try {
            worker.client.destroy();
          } catch {
            // Ignore client destroy failures during shutdown.
          }
        })
    );
  }

  const exitCode = summary.loginFailures > 0 || summary.channelFailures > 0 || summary.connectionFailures > 0
    ? 1
    : 0;

  log("Probe summary", summary);
  if (summary.messageEvents === 0) {
    log("No non-bot messageCreate events were observed during the probe window.");
  }
  if (summary.chatCommandEvents === 0) {
    log("No chat input commands were observed during the probe window.");
  }
  if (summary.speakingStarts === 0 && voiceChannelIds.length > 0) {
    log("No speaking start events were observed during the probe window.");
  }
  process.exitCode = exitCode;
}

main().catch((error) => {
  console.error("[probe] Fatal error", error);
  process.exitCode = 1;
});