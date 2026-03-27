import crypto from "node:crypto";

export class GiveawayService {
  constructor(db, logger) {
    this.db = db;
    this.logger = logger;
  }

  startGiveaway({ guildId, channelId, title, durationMinutes, entryCost, maxWinners, createdBy }) {
    const active = this.db.getActiveGiveaway(guildId);
    if (active) {
      return { ok: false, reason: `Giveaway #${active.id} is already active.` };
    }

    const endsAt = new Date(Date.now() + durationMinutes * 60_000).toISOString();
    const giveaway = this.db.createGiveaway({
      guildId,
      channelId,
      title,
      entryCost,
      maxWinners,
      createdBy,
      endsAtIso: endsAt
    });

    return { ok: true, giveaway };
  }

  getStatus(guildId) {
    return this.db.getActiveGiveaway(guildId);
  }

  enterGiveaway({ guildId, userId, eventKey, giveawayId = null, entryCostOverride = null }) {
    const target = giveawayId ? this.db.getGiveawayById(giveawayId) : this.db.getActiveGiveaway(guildId);
    if (!target) {
      return { ok: false, reason: "No matching giveaway found." };
    }

    return this.db.enterGiveaway({ giveawayId: target.id, userId, eventKey, entryCostOverride });
  }

  endGiveawayNow({ guildId, giveawayId = null }) {
    const target = giveawayId ? this.db.getGiveawayById(giveawayId) : this.db.getActiveGiveaway(guildId);
    if (!target) {
      return { ok: false, reason: "No matching giveaway found." };
    }
    if (target.status !== "active") {
      return { ok: false, reason: "Giveaway is not active." };
    }

    const entries = this.db.getGiveawayEntries(target.id);
    const winners = drawWeightedWinners(entries, target.max_winners);
    const finish = this.db.endGiveawayWithWinners(target.id, winners);

    if (!finish.ok) {
      return finish;
    }

    this.logger.info("Giveaway ended", {
      giveawayId: target.id,
      winners,
      entryCount: entries.reduce((sum, item) => sum + item.entry_count, 0)
    });

    return { ok: true, giveaway: target, winners };
  }

  reroll({ giveawayId, count = 1 }) {
    const giveaway = this.db.getGiveawayById(giveawayId);
    if (!giveaway) {
      return { ok: false, reason: "Giveaway not found." };
    }

    const entries = this.db.getGiveawayEntries(giveawayId);
    const existingWinners = new Set(this.db.getGiveawayWinners(giveawayId).map((row) => row.user_id));
    const filteredEntries = entries.filter((entry) => !existingWinners.has(entry.user_id));
    const rerollWinners = drawWeightedWinners(filteredEntries, count);

    return { ok: true, giveaway, winners: rerollWinners };
  }

  recoverExpiredGiveaways() {
    const expired = this.db.getExpiredActiveGiveaways();
    const results = [];

    for (const giveaway of expired) {
      const ended = this.endGiveawayNow({ guildId: giveaway.guild_id, giveawayId: giveaway.id });
      results.push({ giveaway, ended });
    }

    return results;
  }
}

function drawWeightedWinners(entries, winnerCount) {
  const pool = entries
    .filter((entry) => entry.entry_count > 0)
    .map((entry) => ({ userId: entry.user_id, weight: entry.entry_count }));

  if (pool.length === 0 || winnerCount <= 0) {
    return [];
  }

  const winners = [];
  while (winners.length < winnerCount && pool.length > 0) {
    const totalWeight = pool.reduce((sum, item) => sum + item.weight, 0);
    let pick = crypto.randomInt(totalWeight);
    let chosenIndex = 0;

    for (let index = 0; index < pool.length; index += 1) {
      pick -= pool[index].weight;
      if (pick < 0) {
        chosenIndex = index;
        break;
      }
    }

    winners.push(pool[chosenIndex].userId);
    pool.splice(chosenIndex, 1);
  }

  return winners;
}
