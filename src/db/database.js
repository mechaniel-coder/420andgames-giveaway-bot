import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

export class BotDatabase {
  constructor(databasePath) {
    const resolvedPath = path.resolve(databasePath);
    fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });

    this.db = new Database(resolvedPath);
    this.db.pragma("journal_mode = WAL");
    this.db.pragma("foreign_keys = ON");

    this.#initializeSchema();
    this.#prepareStatements();
  }

  #initializeSchema() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        user_id TEXT PRIMARY KEY,
        first_seen_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS ticket_ledger (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id TEXT NOT NULL,
        event_key TEXT NOT NULL UNIQUE,
        source_type TEXT NOT NULL,
        source_id TEXT NOT NULL,
        amount INTEGER NOT NULL,
        reason TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY(user_id) REFERENCES users(user_id)
      );

      CREATE TABLE IF NOT EXISTS user_flags (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id TEXT NOT NULL,
        flag TEXT NOT NULL,
        details TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY(user_id) REFERENCES users(user_id)
      );

      CREATE TABLE IF NOT EXISTS giveaways (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        guild_id TEXT NOT NULL,
        channel_id TEXT NOT NULL,
        title TEXT NOT NULL,
        status TEXT NOT NULL,
        entry_cost INTEGER NOT NULL,
        max_winners INTEGER NOT NULL,
        created_by TEXT NOT NULL,
        ends_at TEXT NOT NULL,
        ended_at TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS giveaway_entries (
        giveaway_id INTEGER NOT NULL,
        user_id TEXT NOT NULL,
        entry_count INTEGER NOT NULL,
        tickets_spent INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY(giveaway_id, user_id),
        FOREIGN KEY(giveaway_id) REFERENCES giveaways(id),
        FOREIGN KEY(user_id) REFERENCES users(user_id)
      );

      CREATE TABLE IF NOT EXISTS giveaway_winners (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        giveaway_id INTEGER NOT NULL,
        user_id TEXT NOT NULL,
        draw_index INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY(giveaway_id) REFERENCES giveaways(id)
      );

      CREATE INDEX IF NOT EXISTS idx_ticket_ledger_user_created ON ticket_ledger(user_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_ticket_ledger_source ON ticket_ledger(source_type, source_id);
      CREATE INDEX IF NOT EXISTS idx_giveaways_guild_status ON giveaways(guild_id, status);
    `);
  }

  #prepareStatements() {
    this.stmts = {
      ensureUser: this.db.prepare(
        "INSERT INTO users (user_id, first_seen_at) VALUES (?, ?) ON CONFLICT(user_id) DO NOTHING"
      ),
      addLedgerEvent: this.db.prepare(
        "INSERT INTO ticket_ledger (user_id, event_key, source_type, source_id, amount, reason, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
      ),
      getBalance: this.db.prepare("SELECT COALESCE(SUM(amount), 0) AS balance FROM ticket_ledger WHERE user_id = ?"),
      getDailyMessageTickets: this.db.prepare(
        "SELECT COALESCE(SUM(amount), 0) AS total FROM ticket_ledger WHERE user_id = ? AND source_type = 'message' AND amount > 0 AND created_at >= ?"
      ),
      getRecentActivity: this.db.prepare(
        "SELECT amount, reason, source_type, created_at FROM ticket_ledger WHERE user_id = ? ORDER BY id DESC LIMIT ?"
      ),
      addUserFlag: this.db.prepare(
        "INSERT INTO user_flags (user_id, flag, details, created_at) VALUES (?, ?, ?, ?)"
      ),
      getUserFlags: this.db.prepare(
        "SELECT flag, details, created_at FROM user_flags WHERE user_id = ? ORDER BY id DESC LIMIT ?"
      ),
      createGiveaway: this.db.prepare(
        "INSERT INTO giveaways (guild_id, channel_id, title, status, entry_cost, max_winners, created_by, ends_at, created_at) VALUES (?, ?, ?, 'active', ?, ?, ?, ?, ?)"
      ),
      getActiveGiveaway: this.db.prepare(
        "SELECT * FROM giveaways WHERE guild_id = ? AND status = 'active' ORDER BY id DESC LIMIT 1"
      ),
      getGiveawayById: this.db.prepare("SELECT * FROM giveaways WHERE id = ?"),
      listGiveaways: this.db.prepare("SELECT * FROM giveaways WHERE guild_id = ? ORDER BY id DESC LIMIT ?"),
      addOrIncrementEntry: this.db.prepare(
        "INSERT INTO giveaway_entries (giveaway_id, user_id, entry_count, tickets_spent, created_at, updated_at) VALUES (?, ?, 1, ?, ?, ?) ON CONFLICT(giveaway_id, user_id) DO UPDATE SET entry_count = entry_count + 1, tickets_spent = tickets_spent + excluded.tickets_spent, updated_at = excluded.updated_at"
      ),
      addOrIncrementEntryN: this.db.prepare(
        "INSERT INTO giveaway_entries (giveaway_id, user_id, entry_count, tickets_spent, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(giveaway_id, user_id) DO UPDATE SET entry_count = entry_count + excluded.entry_count, tickets_spent = tickets_spent + excluded.tickets_spent, updated_at = excluded.updated_at"
      ),
      getEntries: this.db.prepare(
        "SELECT user_id, entry_count FROM giveaway_entries WHERE giveaway_id = ? AND entry_count > 0"
      ),
      setGiveawayEnded: this.db.prepare(
        "UPDATE giveaways SET status = 'ended', ended_at = ? WHERE id = ? AND status = 'active'"
      ),
      insertWinner: this.db.prepare(
        "INSERT INTO giveaway_winners (giveaway_id, user_id, draw_index, created_at) VALUES (?, ?, ?, ?)"
      ),
      getWinners: this.db.prepare(
        "SELECT user_id, draw_index, created_at FROM giveaway_winners WHERE giveaway_id = ? ORDER BY draw_index ASC"
      ),
      getActiveGiveawaysExpired: this.db.prepare(
        "SELECT * FROM giveaways WHERE status = 'active' AND ends_at <= ?"
      )
    };

    this.tx = {
      enterGiveaway: this.db.transaction((args) => {
        const giveaway = this.stmts.getGiveawayById.get(args.giveawayId);
        if (!giveaway || giveaway.status !== "active") {
          return { ok: false, reason: "Giveaway is not active." };
        }

        this.stmts.ensureUser.run(args.userId, args.nowIso);
        const chargedCost = Number.isInteger(args.entryCostOverride) && args.entryCostOverride > 0
          ? args.entryCostOverride
          : giveaway.entry_cost;

        const balanceRow = this.stmts.getBalance.get(args.userId);
        if (balanceRow.balance < chargedCost) {
          return { ok: false, reason: `Not enough buds. Need ${chargedCost}.` };
        }

        try {
          this.stmts.addLedgerEvent.run(
            args.userId,
            args.eventKey,
            "giveaway_entry",
            String(giveaway.id),
            -chargedCost,
            `Entered giveaway #${giveaway.id}`,
            args.nowIso
          );
        } catch (error) {
          if (error && String(error.message).includes("UNIQUE")) {
            return { ok: true, duplicate: true, giveaway };
          }
          throw error;
        }

        this.stmts.addOrIncrementEntry.run(
          giveaway.id,
          args.userId,
          chargedCost,
          args.nowIso,
          args.nowIso
        );

        return { ok: true, duplicate: false, giveaway, chargedCost };
      }),
      closeGiveawayWithWinners: this.db.transaction((args) => {
        const update = this.stmts.setGiveawayEnded.run(args.nowIso, args.giveawayId);
        if (update.changes === 0) {
          return { ok: false, reason: "Giveaway is already ended or missing." };
        }

        args.winners.forEach((winnerId, index) => {
          this.stmts.insertWinner.run(args.giveawayId, winnerId, index + 1, args.nowIso);
        });

        return { ok: true };
      })
    };
  }

  ensureUser(userId) {
    this.stmts.ensureUser.run(userId, new Date().toISOString());
  }

  addTicketEvent({ userId, eventKey, sourceType, sourceId, amount, reason }) {
    this.ensureUser(userId);
    const nowIso = new Date().toISOString();

    try {
      this.stmts.addLedgerEvent.run(userId, eventKey, sourceType, sourceId, amount, reason, nowIso);
      return { applied: true };
    } catch (error) {
      if (error && String(error.message).includes("UNIQUE")) {
        return { applied: false };
      }
      throw error;
    }
  }

  getTicketBalance(userId) {
    this.ensureUser(userId);
    return this.stmts.getBalance.get(userId).balance;
  }

  getDailyMessageTickets(userId, dayStartIso) {
    this.ensureUser(userId);
    return this.stmts.getDailyMessageTickets.get(userId, dayStartIso).total;
  }

  getRecentActivity(userId, limit = 10) {
    this.ensureUser(userId);
    return this.stmts.getRecentActivity.all(userId, limit);
  }

  addUserFlag(userId, flag, details) {
    this.ensureUser(userId);
    this.stmts.addUserFlag.run(userId, flag, details, new Date().toISOString());
  }

  getUserFlags(userId, limit = 5) {
    this.ensureUser(userId);
    return this.stmts.getUserFlags.all(userId, limit);
  }

  createGiveaway({ guildId, channelId, title, entryCost, maxWinners, createdBy, endsAtIso }) {
    const nowIso = new Date().toISOString();
    const result = this.stmts.createGiveaway.run(guildId, channelId, title, entryCost, maxWinners, createdBy, endsAtIso, nowIso);
    return this.stmts.getGiveawayById.get(result.lastInsertRowid);
  }

  getActiveGiveaway(guildId) {
    return this.stmts.getActiveGiveaway.get(guildId) ?? null;
  }

  getGiveawayById(id) {
    return this.stmts.getGiveawayById.get(id) ?? null;
  }

  listGiveaways(guildId, limit = 10) {
    return this.stmts.listGiveaways.all(guildId, limit);
  }

  enterGiveaway({ giveawayId, userId, eventKey, entryCostOverride = null }) {
    return this.tx.enterGiveaway({
      giveawayId,
      userId,
      eventKey,
      entryCostOverride,
      nowIso: new Date().toISOString()
    });
  }

  getGiveawayEntries(giveawayId) {
    return this.stmts.getEntries.all(giveawayId);
  }

  endGiveawayWithWinners(giveawayId, winners) {
    return this.tx.closeGiveawayWithWinners({
      giveawayId,
      winners,
      nowIso: new Date().toISOString()
    });
  }

  getGiveawayWinners(giveawayId) {
    return this.stmts.getWinners.all(giveawayId);
  }

  getExpiredActiveGiveaways() {
    return this.stmts.getActiveGiveawaysExpired.all(new Date().toISOString());
  }

  close() {
    this.db.close();
  }
}
