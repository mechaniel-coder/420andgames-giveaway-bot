import http from "node:http";
import crypto from "node:crypto";

export class DashboardService {
  /** Serializes admin write requests to prevent concurrent read-modify-write races. */
  #adminLock = Promise.resolve();

  constructor({ db, activityService, giveawayService, voiceMonitor, config, logger, discordClient }) {
    this.db = db;
    this.activityService = activityService;
    this.giveawayService = giveawayService;
    this.voiceMonitor = voiceMonitor;
    this.config = config;
    this.logger = logger;
    this.client = discordClient;
    this.port = config.dashboardPort ?? 3420;
    this.password = config.dashboardPassword || "";
    this.server = null;
    /** userId → { info: { username, displayName, avatar }, expiresAt: number } */
    this.memberCache = new Map();
    /** Set of valid session tokens */
    this.sessions = new Set();
  }

  start() {
    this.server = http.createServer((req, res) => this.#handleRequest(req, res));
    // Bind to 0.0.0.0 when password is set (remote access), else localhost only
    const bind = this.config.dashboardBind || (this.password ? "0.0.0.0" : "127.0.0.1");
    this.server.listen(this.port, bind, () => {
      this.logger.info("Dashboard running", { url: `http://${bind === "0.0.0.0" ? "<your-ip>" : "localhost"}:${this.port}`, auth: !!this.password });
    });
  }

  stop() {
    this.server?.close();
  }

  async #resolveMember(userId) {
    const cached = this.memberCache.get(userId);
    if (cached && cached.expiresAt > Date.now()) return cached.info;
    const guildId = this.config.discord.guildId;
    const guild = guildId ? this.client.guilds.cache.get(guildId) : this.client.guilds.cache.first();
    if (!guild) return null;
    try {
      const member = await guild.members.fetch({ user: userId, force: true });
      const info = {
        username: member.user.tag ?? member.user.username,
        displayName: member.displayName ?? member.user.globalName ?? member.user.username,
        avatar: member.user.displayAvatarURL({ size: 64 })
      };
      this.memberCache.set(userId, { info, expiresAt: Date.now() + 10 * 60_000 });
      return info;
    } catch (e1) {
      // Try REST API directly
      try {
        const res = await fetch(`https://discord.com/api/v10/guilds/${guild.id}/members/${userId}`, {
          headers: { Authorization: `Bot ${this.config.discord.token}` }
        });
        if (res.ok) {
          const data = await res.json();
          const u = data.user ?? {};
          const info = {
            username: u.username ?? userId,
            displayName: data.nick ?? u.global_name ?? u.username ?? userId,
            avatar: u.avatar ? `https://cdn.discordapp.com/avatars/${userId}/${u.avatar}.webp?size=64` : null
          };
          this.memberCache.set(userId, { info, expiresAt: Date.now() + 10 * 60_000 });
          return info;
        }
      } catch { /* ignore */ }
      // Don't cache null — retry next request
      this.logger.debug("Could not resolve member", { userId, error: String(e1) });
      return null;
    }
  }

  #parseCookies(req) {
    const header = req.headers.cookie || "";
    const cookies = {};
    for (const pair of header.split(";")) {
      const [k, ...v] = pair.split("=");
      if (k) cookies[k.trim()] = v.join("=").trim();
    }
    return cookies;
  }

  #isAuthenticated(req) {
    if (!this.password) return true; // no password = no auth required
    const cookies = this.#parseCookies(req);
    return cookies.dash_session && this.sessions.has(cookies.dash_session);
  }

  #renderLoginHTML(error = "") {
    return `<!DOCTYPE html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Dashboard Login</title>
<style>
  :root { --bg: #0e0e10; --card: #18181b; --border: #2d2d33; --text: #efeff1; --accent: #9147ff; --red: #ff4444; }
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { font-family: 'Segoe UI', system-ui, -apple-system, sans-serif; background: var(--bg); color: var(--text); min-height: 100vh; display: flex; align-items: center; justify-content: center; }
  .login-card { background: var(--card); border: 1px solid var(--border); border-radius: 12px; padding: 40px; width: 100%; max-width: 380px; }
  .login-card h1 { font-size: 22px; margin-bottom: 24px; text-align: center; }
  .login-card input { width: 100%; padding: 12px 16px; border: 1px solid var(--border); border-radius: 8px; background: var(--bg); color: var(--text); font-size: 15px; margin-bottom: 16px; outline: none; }
  .login-card input:focus { border-color: var(--accent); }
  .login-card button { width: 100%; padding: 12px; border: none; border-radius: 8px; background: var(--accent); color: #fff; font-size: 15px; font-weight: 600; cursor: pointer; }
  .login-card button:hover { opacity: 0.9; }
  .error { color: var(--red); font-size: 13px; margin-bottom: 12px; text-align: center; }
</style></head><body>
<div class="login-card">
  <h1>🔒 Dashboard</h1>
  ${error ? `<div class="error">${error}</div>` : ""}
  <form method="POST" action="/login">
    <input type="password" name="password" placeholder="Password" autofocus required>
    <button type="submit">Sign In</button>
  </form>
</div></body></html>`;
  }

  async #handleRequest(req, res) {
    const url = new URL(req.url, `http://${req.headers.host}`);
    try {
      // CORS preflight for POST requests
      if (req.method === "OPTIONS") {
        res.writeHead(204, {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type"
        });
        return res.end();
      }

      // --- Login / Logout routes (unauthenticated) ---
      if (this.password) {
        if (req.method === "POST" && url.pathname === "/login") {
          const body = await this.#parseFormBody(req);
          const input = body.password || "";
          const passMatch = input.length === this.password.length &&
            crypto.timingSafeEqual(Buffer.from(input), Buffer.from(this.password));
          if (passMatch) {
            const token = crypto.randomBytes(32).toString("hex");
            this.sessions.add(token);
            res.writeHead(302, {
              Location: "/",
              "Set-Cookie": `dash_session=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=86400`
            });
            this.logger.info("Dashboard login successful", { ip: req.socket.remoteAddress });
            return res.end();
          }
          res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
          return res.end(this.#renderLoginHTML("Incorrect password"));
        }

        if (req.method === "GET" && url.pathname === "/logout") {
          const cookies = this.#parseCookies(req);
          if (cookies.dash_session) this.sessions.delete(cookies.dash_session);
          res.writeHead(302, {
            Location: "/login",
            "Set-Cookie": "dash_session=; Path=/; HttpOnly; Max-Age=0"
          });
          return res.end();
        }

        // Auth gate: everything below requires a valid session
        if (!this.#isAuthenticated(req)) {
          if (url.pathname.startsWith("/api/")) {
            return this.#jsonResponse(res, { error: "Unauthorized" }, 401);
          }
          res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
          return res.end(this.#renderLoginHTML());
        }
      }

      // GET routes
      if (req.method === "GET") {
        if (url.pathname === "/api/leaderboard") return this.#jsonResponse(res, await this.#getLeaderboard());
        if (url.pathname === "/api/live") return this.#jsonResponse(res, await this.#getLiveState());
        if (url.pathname === "/api/giveaways") return this.#jsonResponse(res, this.#getGiveaways());
        if (url.pathname === "/api/user") {
          const userId = url.searchParams.get("id");
          if (!userId) return this.#jsonResponse(res, { error: "Missing ?id=" }, 400);
          return this.#jsonResponse(res, this.#getUserDetail(userId));
        }
        // Default: serve dashboard HTML
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        return res.end(this.#renderHTML());
      }

      // POST admin routes
      if (req.method === "POST" && url.pathname.startsWith("/api/admin/")) {
        const body = await this.#parseBody(req);
        if (url.pathname.startsWith("/api/admin/giveaway/")) {
          return this.#jsonResponse(res, await this.#withAdminLock(() => this.#handleGiveawayAdmin(url.pathname, body)));
        }
        return this.#jsonResponse(res, await this.#withAdminLock(() => this.#handleAdmin(url.pathname, body)));
      }

      this.#jsonResponse(res, { error: "Not found" }, 404);
    } catch (err) {
      this.logger.error("Dashboard request error", { path: url.pathname, error: String(err) });
      this.#jsonResponse(res, { error: "Internal error" }, 500);
    }
  }

  /** Runs `fn` after all previously queued admin operations complete. */
  #withAdminLock(fn) {
    const next = this.#adminLock.then(fn);
    this.#adminLock = next.catch(() => {});
    return next;
  }

  #jsonResponse(res, data, status = 200) {
    res.writeHead(status, { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" });
    res.end(JSON.stringify(data));
  }

  #parseBody(req) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      req.on("data", c => chunks.push(c));
      req.on("end", () => {
        try { resolve(JSON.parse(Buffer.concat(chunks).toString())); }
        catch { resolve({}); }
      });
      req.on("error", reject);
    });
  }

  #parseFormBody(req) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      req.on("data", c => chunks.push(c));
      req.on("end", () => {
        const params = new URLSearchParams(Buffer.concat(chunks).toString());
        const obj = {};
        for (const [k, v] of params) obj[k] = v;
        resolve(obj);
      });
      req.on("error", reject);
    });
  }

  // --- Admin actions ---
  #handleAdmin(pathname, body) {
    const action = pathname.replace("/api/admin/", "");
    const { userId } = body;
    if (!userId) return { ok: false, error: "Missing userId" };

    const guildId = this.config.discord.guildId;
    const key = `${guildId}:${userId}`;

    switch (action) {
      case "adjust-tickets": {
        const amount = parseInt(body.amount, 10);
        if (!amount || amount === 0) return { ok: false, error: "amount must be a non-zero integer" };
        const reason = String(body.reason || "Admin adjustment").slice(0, 200);
        const eventKey = `admin-${userId}-${Date.now()}`;
        const result = this.db.addTicketEvent({
          userId, eventKey, sourceType: "admin", sourceId: "dashboard", amount, reason
        });
        const balance = this.db.getTicketBalance(userId);
        this.logger.info("Admin bud adjustment", { userId, amount, reason, balance });
        return { ok: true, applied: result.applied, balance };
      }

      case "set-balance": {
        const target = parseInt(body.balance, 10);
        if (target == null || isNaN(target) || target < 0) return { ok: false, error: "balance must be a non-negative integer" };
        const current = this.db.getTicketBalance(userId);
        const delta = target - current;
        if (delta === 0) return { ok: true, balance: current, delta: 0 };
        const reason = String(body.reason || `Admin set balance to ${target}`).slice(0, 200);
        const eventKey = `admin-setbal-${userId}-${Date.now()}`;
        this.db.addTicketEvent({
          userId, eventKey, sourceType: "admin", sourceId: "dashboard", amount: delta, reason
        });
        this.logger.info("Admin set balance", { userId, target, delta, reason });
        return { ok: true, balance: target, delta };
      }

      case "reset-accrued": {
        const prev = this.activityService.voiceSpeakingAccruedMs.get(key) ?? 0;
        this.activityService.voiceSpeakingAccruedMs.set(key, 0);
        this.activityService.voiceCreditBuckets.delete(key);
        this.logger.info("Admin reset accrued", { userId, prevMs: prev });
        return { ok: true, prevMs: prev };
      }

      case "add-flag": {
        const flag = String(body.flag || "admin-note").slice(0, 50);
        const details = String(body.details || "").slice(0, 500);
        this.db.addUserFlag(userId, flag, details);
        this.logger.info("Admin added flag", { userId, flag, details });
        return { ok: true, flag };
      }

      case "clear-flags": {
        const deleted = this.db.db.prepare("DELETE FROM user_flags WHERE user_id = ?").run(userId).changes;
        this.logger.info("Admin cleared flags", { userId, deleted });
        return { ok: true, deleted };
      }

      case "reset-keepalive": {
        this.activityService.keepAliveConfirmedAt.delete(key);
        this.logger.info("Admin reset keep-alive", { userId });
        return { ok: true };
      }

      case "reset-anomaly": {
        this.activityService.anomalyMetrics.delete(key);
        this.logger.info("Admin reset anomaly", { userId });
        return { ok: true };
      }

      case "kick-from-vc": {
        const presence = this.activityService.voicePresenceData.get(key);
        if (!presence) return { ok: false, error: "User not in VC" };
        // Flush any pending credit, then clear presence
        this.activityService.voiceSpeakingAccruedMs.set(key, 0);
        this.activityService.voiceSpeakingSessions.delete(key);
        this.activityService.voicePresenceData.delete(key);
        this.activityService.keepAliveConfirmedAt.delete(key);
        this.logger.info("Admin removed user from VC tracking", { userId });
        return { ok: true };
      }

      case "reset-tickets": {
        const current = this.db.getTicketBalance(userId);
        if (current === 0) return { ok: true, balance: 0, delta: 0 };
        const eventKey = `admin-reset-${userId}-${Date.now()}`;
        this.db.addTicketEvent({
          userId, eventKey, sourceType: "admin", sourceId: "dashboard",
          amount: -current, reason: "Admin reset buds to 0"
        });
        this.activityService.voiceSpeakingAccruedMs.set(key, 0);
        this.activityService.voiceCreditBuckets.delete(key);
        this.logger.info("Admin reset user buds", { userId, previous: current });
        return { ok: true, balance: 0, previous: current };
      }

      case "reset-all-tickets": {
        const rows = this.db.db.prepare(
          "SELECT user_id, COALESCE(SUM(amount), 0) AS balance FROM ticket_ledger GROUP BY user_id HAVING balance > 0"
        ).all();
        let resetCount = 0;
        for (const row of rows) {
          const eventKey = `admin-bulkreset-${row.user_id}-${Date.now()}`;
          this.db.addTicketEvent({
            userId: row.user_id, eventKey, sourceType: "admin", sourceId: "dashboard",
            amount: -row.balance, reason: "Admin bulk reset all buds"
          });
          resetCount++;
        }
        // Clear all in-memory accrued state
        this.activityService.voiceSpeakingAccruedMs.clear();
        this.activityService.voiceCreditBuckets.clear();
        this.logger.info("Admin bulk reset all buds", { usersReset: resetCount });
        return { ok: true, usersReset: resetCount };
      }

      default:
        return { ok: false, error: `Unknown action: ${action}` };
    }
  }

  // --- Giveaway admin actions ---
  #handleGiveawayAdmin(pathname, body) {
    const action = pathname.replace("/api/admin/giveaway/", "");
    const guildId = this.config.discord.guildId;

    switch (action) {
      case "create": {
        const title = String(body.title || "").trim().slice(0, 100);
        if (!title) return { ok: false, error: "Title is required" };
        const durationMinutes = parseInt(body.durationMinutes, 10);
        if (!durationMinutes || durationMinutes < 1) return { ok: false, error: "Duration must be at least 1 minute" };
        const entryCost = parseInt(body.entryCost, 10);
        if (!entryCost || entryCost < 1) return { ok: false, error: "Entry cost must be at least 1" };
        const maxWinners = parseInt(body.maxWinners, 10) || 1;
        const result = this.giveawayService.startGiveaway({
          guildId,
          channelId: "dashboard",
          title,
          durationMinutes,
          entryCost,
          maxWinners,
          createdBy: "dashboard-admin"
        });
        if (result.ok) this.logger.info("Admin created giveaway", { id: result.giveaway.id, title });
        return result;
      }

      case "end": {
        const giveawayId = parseInt(body.giveawayId, 10);
        if (!giveawayId) return { ok: false, error: "giveawayId is required" };
        const result = this.giveawayService.endGiveawayNow({ guildId, giveawayId });
        if (result.ok) this.logger.info("Admin ended giveaway", { giveawayId, winners: result.winners });
        return result;
      }

      case "reroll": {
        const giveawayId = parseInt(body.giveawayId, 10);
        if (!giveawayId) return { ok: false, error: "giveawayId is required" };
        const count = parseInt(body.count, 10) || 1;
        const result = this.giveawayService.reroll({ giveawayId, count });
        if (result.ok) this.logger.info("Admin rerolled giveaway", { giveawayId, winners: result.winners });
        return result;
      }

      case "modify": {
        const giveawayId = parseInt(body.giveawayId, 10);
        if (!giveawayId) return { ok: false, error: "giveawayId is required" };
        const giveaway = this.db.getGiveawayById(giveawayId);
        if (!giveaway) return { ok: false, error: "Giveaway not found" };
        if (giveaway.status !== "active") return { ok: false, error: "Can only modify active giveaways" };
        const updates = [];
        if (body.title) {
          this.db.db.prepare("UPDATE giveaways SET title = ? WHERE id = ?").run(String(body.title).slice(0, 100), giveawayId);
          updates.push("title");
        }
        if (body.entryCost != null) {
          const cost = parseInt(body.entryCost, 10);
          if (cost >= 1) { this.db.db.prepare("UPDATE giveaways SET entry_cost = ? WHERE id = ?").run(cost, giveawayId); updates.push("entryCost"); }
        }
        if (body.maxWinners != null) {
          const mw = parseInt(body.maxWinners, 10);
          if (mw >= 1) { this.db.db.prepare("UPDATE giveaways SET max_winners = ? WHERE id = ?").run(mw, giveawayId); updates.push("maxWinners"); }
        }
        if (body.addMinutes != null) {
          const add = parseInt(body.addMinutes, 10);
          if (add !== 0) {
            const newEnds = new Date(new Date(giveaway.ends_at).getTime() + add * 60_000).toISOString();
            this.db.db.prepare("UPDATE giveaways SET ends_at = ? WHERE id = ?").run(newEnds, giveawayId);
            updates.push("ends_at");
          }
        }
        this.logger.info("Admin modified giveaway", { giveawayId, updates });
        return { ok: true, updated: updates, giveaway: this.db.getGiveawayById(giveawayId) };
      }

      case "cancel": {
        const giveawayId = parseInt(body.giveawayId, 10);
        if (!giveawayId) return { ok: false, error: "giveawayId is required" };
        const giveaway = this.db.getGiveawayById(giveawayId);
        if (!giveaway) return { ok: false, error: "Giveaway not found" };
        if (giveaway.status !== "active") return { ok: false, error: "Can only cancel active giveaways" };
        this.db.db.prepare("UPDATE giveaways SET status = 'cancelled', ended_at = ? WHERE id = ?").run(new Date().toISOString(), giveawayId);
        // Refund all entries
        const entries = this.db.getGiveawayEntries(giveawayId);
        let refunded = 0;
        for (const e of entries) {
          const refundAmt = e.entry_count * giveaway.entry_cost;
          if (refundAmt > 0) {
            this.db.addTicketEvent({
              userId: e.user_id,
              eventKey: `refund-cancel-${giveawayId}-${e.user_id}-${Date.now()}`,
              sourceType: "admin",
              sourceId: "giveaway-cancel",
              amount: refundAmt,
              reason: `Refund: giveaway #${giveawayId} cancelled`
            });
            refunded += refundAmt;
          }
        }
        this.logger.info("Admin cancelled giveaway", { giveawayId, refundedBuds: refunded });
        return { ok: true, refundedBuds: refunded };
      }

      default:
        return { ok: false, error: `Unknown giveaway action: ${action}` };
    }
  }

  // --- Leaderboard: all users ranked by bud balance ---
  async #getLeaderboard() {
    const rows = this.db.db.prepare(`
      SELECT u.user_id,
             COALESCE(SUM(t.amount), 0) AS balance,
             COUNT(CASE WHEN t.source_type IN ('voice', 'voice-speaking') THEN 1 END) AS voice_events,
             COALESCE(SUM(CASE WHEN t.source_type IN ('voice', 'voice-speaking') THEN t.amount ELSE 0 END), 0) AS voice_buds,
             COUNT(CASE WHEN t.source_type = 'message' THEN 1 END) AS msg_events,
             COALESCE(SUM(CASE WHEN t.source_type = 'message' THEN t.amount ELSE 0 END), 0) AS msg_buds,
             u.first_seen_at
      FROM users u
      LEFT JOIN ticket_ledger t ON t.user_id = u.user_id
      GROUP BY u.user_id
      ORDER BY balance DESC
    `).all();

    const results = [];
    for (const r of rows) {
      const m = await this.#resolveMember(r.user_id);
      results.push({
        userId: r.user_id,
        username: m?.username ?? r.user_id,
        displayName: m?.displayName ?? null,
        avatar: m?.avatar ?? null,
        balance: r.balance,
        voiceBuds: r.voice_buds,
        voiceEvents: r.voice_events,
        msgBuds: r.msg_buds,
        msgEvents: r.msg_events,
        firstSeen: r.first_seen_at
      });
    }
    return results;
  }

  // --- Live voice state: who's talking right now ---
  async #getLiveState() {
    const presence = [];
    for (const [key, data] of this.activityService.voicePresenceData) {
      const session = this.activityService.voiceSpeakingSessions.get(key);
      const accruedMs = this.activityService.voiceSpeakingAccruedMs.get(key) ?? 0;
      const m = await this.#resolveMember(data.userId);
      const guildId = this.config.discord.guildId;
      const guild = guildId ? this.client.guilds.cache.get(guildId) : this.client.guilds.cache.first();
      const channel = guild?.channels.cache.get(data.channelId) ?? (await this.client.channels.fetch(data.channelId).catch(() => null));
      const channelName = channel?.name ?? data.channelId;

      presence.push({
        userId: data.userId,
        username: m?.username ?? data.userId,
        displayName: m?.displayName ?? null,
        channelId: data.channelId,
        channelName,
        isActive: data.isActive,
        isMuted: data.isMuted,
        selfVideo: data.selfVideo,
        streaming: data.streaming,
        isSpeaking: Boolean(session?.startedAtMs),
        speakingSinceMs: session?.startedAtMs ?? null,
        accruedMs,
        keepAliveConfirmed: this.activityService.keepAliveConfirmedAt.has(key)
      });
    }

    // Connection status per channel
    const connections = [];
    for (const [connKey] of this.voiceMonitor.voiceConnections) {
      connections.push(connKey);
    }

    return {
      timestamp: Date.now(),
      usersInVc: presence,
      activeConnections: connections,
      monitorWorkers: this.voiceMonitor.workers.length,
      assignedChannels: this.voiceMonitor.channelAssignments.size
    };
  }

  // --- Giveaway overview ---
  #getGiveaways() {
    const guildId = this.config.discord.guildId;
    const giveaways = this.db.listGiveaways(guildId, 20);
    return giveaways.map(g => {
      const entries = this.db.getGiveawayEntries(g.id);
      const winners = g.status === "ended" ? this.db.getGiveawayWinners(g.id) : [];
      return {
        ...g,
        totalEntries: entries.reduce((sum, e) => sum + e.entry_count, 0),
        uniqueEntrants: entries.length,
        winners: winners.map(w => w.user_id)
      };
    });
  }

  // --- Per-user detail ---
  #getUserDetail(userId) {
    const balance = this.db.getTicketBalance(userId);
    const activity = this.db.getRecentActivity(userId, 50);
    const flags = this.db.getUserFlags(userId, 20);

    const key = `${this.config.discord.guildId}:${userId}`;
    const accruedMs = this.activityService.voiceSpeakingAccruedMs.get(key) ?? 0;
    const presence = this.activityService.voicePresenceData.get(key) ?? null;
    const session = this.activityService.voiceSpeakingSessions.get(key) ?? null;
    const anomaly = this.activityService.anomalyMetrics.get(key) ?? null;

    return { userId, balance, accruedMs, presence, session, activity, flags, anomaly };
  }

  // --- Dashboard HTML (single-page with auto-refresh) ---
  #renderHTML() {
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Giveaway Bot Dashboard</title>
<style>
  :root { --bg: #0e0e10; --card: #18181b; --border: #2d2d33; --text: #efeff1; --dim: #adadb8; --accent: #9147ff; --green: #00e676; --red: #ff4444; --yellow: #ffc107; --blue: #00b8d4; }
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { font-family: 'Segoe UI', system-ui, -apple-system, sans-serif; background: var(--bg); color: var(--text); min-height: 100vh; }
  .header { background: var(--card); border-bottom: 1px solid var(--border); padding: 16px 24px; display: flex; justify-content: space-between; align-items: center; }
  .header h1 { font-size: 20px; font-weight: 600; }
  .header .status { font-size: 13px; color: var(--dim); }
  .header .dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; background: var(--green); margin-right: 6px; }
  .container { max-width: 1400px; margin: 0 auto; padding: 20px 24px; }
  .grid { display: grid; gap: 20px; grid-template-columns: 1fr 1fr; }
  .full-width { grid-column: 1 / -1; }
  .card { background: var(--card); border: 1px solid var(--border); border-radius: 12px; padding: 20px; }
  .card h2 { font-size: 15px; font-weight: 600; color: var(--dim); text-transform: uppercase; letter-spacing: 1px; margin-bottom: 16px; }
  table { width: 100%; border-collapse: collapse; font-size: 14px; }
  th { text-align: left; padding: 8px 12px; color: var(--dim); font-weight: 500; font-size: 12px; text-transform: uppercase; letter-spacing: 0.5px; border-bottom: 1px solid var(--border); }
  td { padding: 8px 12px; border-bottom: 1px solid var(--border); }
  tr:last-child td { border-bottom: none; }
  tr:hover td { background: rgba(145,71,255,0.05); }
  .badge { display: inline-block; padding: 2px 8px; border-radius: 10px; font-size: 11px; font-weight: 600; }
  .badge-green { background: rgba(0,230,118,0.15); color: var(--green); }
  .badge-red { background: rgba(255,68,68,0.15); color: var(--red); }
  .badge-yellow { background: rgba(255,193,7,0.15); color: var(--yellow); }
  .badge-blue { background: rgba(0,184,212,0.15); color: var(--blue); }
  .badge-purple { background: rgba(145,71,255,0.15); color: var(--accent); }
  .stat-row { display: flex; gap: 16px; flex-wrap: wrap; margin-bottom: 20px; }
  .stat-box { background: var(--bg); border: 1px solid var(--border); border-radius: 8px; padding: 14px 18px; flex: 1; min-width: 140px; }
  .stat-box .label { font-size: 11px; color: var(--dim); text-transform: uppercase; letter-spacing: 0.5px; }
  .stat-box .value { font-size: 28px; font-weight: 700; margin-top: 4px; }
  .bar { height: 6px; background: var(--bg); border-radius: 3px; overflow: hidden; margin-top: 4px; }
  .bar-fill { height: 100%; border-radius: 3px; transition: width 0.5s ease; }
  .avatar { width: 28px; height: 28px; border-radius: 50%; vertical-align: middle; margin-right: 8px; }
  .pulse { animation: pulse 2s infinite; }
  @keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.4; } }
  .user-link { cursor: pointer; color: var(--accent); text-decoration: none; }
  .user-link:hover { text-decoration: underline; }
  #user-modal { display: none; position: fixed; top: 0; left: 0; right: 0; bottom: 0; background: rgba(0,0,0,0.7); z-index: 100; justify-content: center; align-items: flex-start; padding-top: 60px; }
  #user-modal.active { display: flex; }
  #user-modal .modal-content { background: var(--card); border: 1px solid var(--border); border-radius: 12px; padding: 24px; max-width: 700px; width: 100%; max-height: 80vh; overflow-y: auto; }
  #user-modal .close-btn { float: right; cursor: pointer; background: none; border: none; color: var(--dim); font-size: 24px; }
  .speaking-indicator { display: inline-block; width: 12px; height: 12px; border-radius: 50%; margin-right: 6px; }
  .speaking-active { background: var(--green); box-shadow: 0 0 8px var(--green); }
  .speaking-idle { background: var(--border); }
  .admin-btn { padding: 8px 16px; border: none; border-radius: 6px; font-size: 13px; font-weight: 600; cursor: pointer; transition: opacity 0.2s; }
  .admin-btn:hover { opacity: 0.85; }
  .admin-btn-accent { background: var(--accent); color: #fff; }
  .admin-btn-red { background: var(--red); color: #fff; }
  .admin-btn-blue { background: var(--blue); color: #000; }
  .admin-btn-yellow { background: var(--yellow); color: #000; }
</style>
</head>
<body>

<div class="header">
  <h1>🎰 Giveaway Bot Dashboard</h1>
  <div class="status"><span class="dot"></span>Live &mdash; refreshing every <span id="interval">3</span>s${this.password ? ' &nbsp;|&nbsp; <a href="/logout" style="color:var(--dim);font-size:13px;text-decoration:underline;">Logout</a>' : ''}</div>
</div>

<div class="container">
  <div class="stat-row" id="stats"></div>
  <div class="grid">
    <div class="card full-width" id="live-card">
      <h2>🔊 Live Voice Activity</h2>
      <table><thead><tr>
        <th></th><th>User</th><th>Channel</th><th>Status</th><th>Speaking</th><th>Accrued</th><th>Video/Stream</th>
      </tr></thead><tbody id="live-body"></tbody></table>
    </div>
    <div class="card">
      <h2>🏆 Bud Leaderboard</h2>
      <table><thead><tr>
        <th>#</th><th>User</th><th>Balance</th><th>Voice</th><th>Messages</th>
      </tr></thead><tbody id="lb-body"></tbody></table>
    </div>
    <div class="card">
      <h2>🎁 Giveaways</h2>
      <div id="giveaway-content"></div>
      <div style="margin-top:12px"><button class="admin-btn admin-btn-red" style="font-size:12px" onclick="adminResetAllTickets()">Reset ALL User Buds to 0</button></div>
      <details style="margin-top:16px">
        <summary style="cursor:pointer;color:var(--accent);font-weight:600;font-size:13px">+ Create Giveaway</summary>
        <div style="margin-top:12px;display:flex;flex-direction:column;gap:8px">
          <input type="text" id="ga-title" placeholder="Title" style="background:var(--bg);border:1px solid var(--border);color:var(--text);padding:8px 12px;border-radius:6px;font-size:14px" />
          <div style="display:flex;gap:8px">
            <input type="number" id="ga-duration" placeholder="Duration (min)" min="1" style="background:var(--bg);border:1px solid var(--border);color:var(--text);padding:8px 12px;border-radius:6px;flex:1;font-size:14px" />
            <input type="number" id="ga-cost" placeholder="Entry cost" min="1" value="1" style="background:var(--bg);border:1px solid var(--border);color:var(--text);padding:8px 12px;border-radius:6px;flex:1;font-size:14px" />
            <input type="number" id="ga-winners" placeholder="Max winners" min="1" value="1" style="background:var(--bg);border:1px solid var(--border);color:var(--text);padding:8px 12px;border-radius:6px;flex:1;font-size:14px" />
          </div>
          <button class="admin-btn admin-btn-accent" onclick="gaCreate()">Create Giveaway</button>
        </div>
      </details>
    </div>
  </div>
</div>

<div id="user-modal">
  <div class="modal-content">
    <button class="close-btn" onclick="closeModal()">&times;</button>
    <div id="modal-body"></div>
  </div>
</div>

<script>
const API = '';
let refreshTimer;

async function fetchJSON(path) {
  const r = await fetch(API + path);
  return r.json();
}

function formatMs(ms) {
  if (ms < 1000) return ms + 'ms';
  const s = Math.floor(ms / 1000);
  if (s < 60) return s + 's';
  const m = Math.floor(s / 60);
  const rs = s % 60;
  if (m < 60) return m + 'm ' + rs + 's';
  const h = Math.floor(m / 60);
  return h + 'h ' + (m % 60) + 'm';
}

function timeSince(ms) {
  if (!ms) return '';
  return formatMs(Date.now() - ms);
}

function escapeHtml(s) {
  const d = document.createElement('div');
  d.textContent = s;
  return d.innerHTML;
}

async function refresh() {
  try {
  const [live, lb, giveaways] = await Promise.all([
    fetchJSON('/api/live'),
    fetchJSON('/api/leaderboard'),
    fetchJSON('/api/giveaways')
  ]);

  const lbArr = Array.isArray(lb) ? lb : [];
  const gaArr = Array.isArray(giveaways) ? giveaways : [];
  const vcArr = Array.isArray(live?.usersInVc) ? live.usersInVc : [];

  // Stats
  const statsEl = document.getElementById('stats');
  const totalBalance = lbArr.reduce((s, u) => s + u.balance, 0);
  const totalVoice = lbArr.reduce((s, u) => s + u.voiceBuds, 0);
  const speaking = vcArr.filter(u => u.isSpeaking).length;
  const activeGiveaways = gaArr.filter(g => g.status === 'active').length;
  statsEl.innerHTML = [
    { label: 'Users in VC', value: vcArr.length, color: 'var(--blue)' },
    { label: 'Speaking Now', value: speaking, color: 'var(--green)' },
    { label: 'Bot Connections', value: (live?.activeConnections?.length || 0) + '/' + (live?.assignedChannels || 0), color: 'var(--accent)' },
    { label: 'Total Buds', value: totalBalance.toLocaleString(), color: 'var(--yellow)' },
    { label: 'Voice Buds', value: totalVoice.toLocaleString(), color: 'var(--green)' },
    { label: 'Active Giveaways', value: activeGiveaways, color: 'var(--accent)' },
  ].map(s => '<div class="stat-box"><div class="label">' + s.label + '</div><div class="value" style="color:' + s.color + '">' + s.value + '</div></div>').join('');

  // Live voice
  const liveBody = document.getElementById('live-body');
  if (vcArr.length === 0) {
    liveBody.innerHTML = '<tr><td colspan="7" style="color:var(--dim);text-align:center;padding:24px">No users in voice channels</td></tr>';
  } else {
    liveBody.innerHTML = vcArr.map(u => {
      const statusBadge = !u.isActive ? '<span class="badge badge-red">Muted</span>' :
        u.isSpeaking ? '<span class="badge badge-green">Active</span>' :
        '<span class="badge badge-blue">Idle</span>';
      const speakDot = u.isSpeaking ? '<span class="speaking-indicator speaking-active pulse"></span>' : '<span class="speaking-indicator speaking-idle"></span>';
      const speakTime = u.isSpeaking && u.speakingSinceMs ? timeSince(u.speakingSinceMs) : '-';
      const vidStream = [u.selfVideo ? '📹' : '', u.streaming ? '🔴' : ''].filter(Boolean).join(' ') || '-';
      const name = escapeHtml(u.displayName || u.username);
      return '<tr>' +
        '<td>' + speakDot + '</td>' +
        '<td><a class="user-link" onclick="showUser(\\'' + u.userId + '\\')">' + name + '</a></td>' +
        '<td>' + escapeHtml(u.channelName) + '</td>' +
        '<td>' + statusBadge + '</td>' +
        '<td>' + speakTime + '</td>' +
        '<td>' + formatMs(u.accruedMs) + '</td>' +
        '<td>' + vidStream + '</td>' +
        '</tr>';
    }).join('');
  }

  // Leaderboard
  const lbBody = document.getElementById('lb-body');
  const maxBal = Math.max(1, ...lbArr.map(u => u.balance));
  lbBody.innerHTML = lbArr.map((u, i) => {
    const pct = Math.round((u.balance / maxBal) * 100);
    const name = escapeHtml(u.displayName || u.username);
    return '<tr>' +
      '<td style="color:var(--dim)">' + (i + 1) + '</td>' +
      '<td><a class="user-link" onclick="showUser(\\'' + u.userId + '\\')">' + name + '</a></td>' +
      '<td><strong>' + u.balance + '</strong><div class="bar"><div class="bar-fill" style="width:' + pct + '%;background:var(--accent)"></div></div></td>' +
      '<td><span class="badge badge-green">' + u.voiceBuds + '</span></td>' +
      '<td><span class="badge badge-blue">' + u.msgBuds + '</span></td>' +
      '</tr>';
  }).join('') || '<tr><td colspan="5" style="color:var(--dim);text-align:center;padding:24px">No users tracked yet</td></tr>';

  // Giveaways
  const gContent = document.getElementById('giveaway-content');
  if (gaArr.length === 0) {
    gContent.innerHTML = '<p style="color:var(--dim);text-align:center;padding:24px">No giveaways yet</p>';
  } else {
    gContent.innerHTML = '<table><thead><tr><th>ID</th><th>Title</th><th>Status</th><th>Entries</th><th>Entrants</th><th>Ends</th><th>Actions</th></tr></thead><tbody>' +
      gaArr.map(g => {
        const st = g.status === 'active' ? '<span class="badge badge-green">Active</span>' :
          g.status === 'cancelled' ? '<span class="badge badge-yellow">Cancelled</span>' :
          '<span class="badge badge-red">Ended</span>';
        const ends = g.status === 'active' ? new Date(g.ends_at).toLocaleString() : (g.ended_at ? new Date(g.ended_at).toLocaleString() : '-');
        let actions = '';
        if (g.status === 'active') {
          actions += '<button class="admin-btn admin-btn-red" style="padding:4px 8px;font-size:11px;margin:2px" onclick="gaEnd(' + g.id + ')">End</button>';
          actions += '<button class="admin-btn admin-btn-yellow" style="padding:4px 8px;font-size:11px;margin:2px" onclick="gaCancel(' + g.id + ')">Cancel</button>';
          actions += '<button class="admin-btn admin-btn-blue" style="padding:4px 8px;font-size:11px;margin:2px" onclick="gaAddTime(' + g.id + ')">+Time</button>';
        } else if (g.status === 'ended') {
          actions += '<button class="admin-btn admin-btn-accent" style="padding:4px 8px;font-size:11px;margin:2px" onclick="gaReroll(' + g.id + ')">Reroll</button>';
        }
        const winnersHtml = g.winners && g.winners.length > 0 ? '<br><span style="font-size:11px;color:var(--yellow)">Winners: ' + g.winners.length + '</span>' : '';
        return '<tr><td>#' + g.id + '</td><td>' + escapeHtml(g.title) + winnersHtml + '</td><td>' + st + '</td><td>' + g.totalEntries + '</td><td>' + g.uniqueEntrants + '</td><td style="font-size:12px">' + ends + '</td><td>' + actions + '</td></tr>';
      }).join('') + '</tbody></table>';
  }
  } catch(e) { console.error('Dashboard refresh error:', e); }
}

async function showUser(userId) {
  const data = await fetchJSON('/api/user?id=' + userId);
  const modal = document.getElementById('user-modal');
  const body = document.getElementById('modal-body');

  let html = '<h2 style="margin-bottom:16px">User: ' + escapeHtml(userId) + '</h2>';
  html += '<div class="stat-row">';
  html += '<div class="stat-box"><div class="label">Balance</div><div class="value" style="color:var(--yellow)">' + data.balance + '</div></div>';
  html += '<div class="stat-box"><div class="label">Accrued (pending)</div><div class="value" style="color:var(--green)">' + formatMs(data.accruedMs) + '</div></div>';
  html += '</div>';

  if (data.presence) {
    html += '<div style="margin-bottom:12px"><strong>Currently in VC:</strong> ' + (data.presence.channelId || 'N/A') +
      ' | Muted: ' + (data.presence.isMuted ? 'Yes' : 'No') +
      ' | Camera: ' + (data.presence.selfVideo ? 'On' : 'Off') +
      ' | Stream: ' + (data.presence.streaming ? 'On' : 'Off') + '</div>';
  }

  if (data.anomaly) {
    html += '<div class="card" style="margin-bottom:12px;border-color:var(--red)"><h2>⚠️ Anomaly Data</h2>';
    html += '<p>Segments: ' + (data.anomaly.segments?.length ?? 0) + ' | Start events: ' + (data.anomaly.startEvents?.length ?? 0) + '</p></div>';
  }

  if (data.flags && data.flags.length > 0) {
    html += '<h3 style="margin:16px 0 8px">🚩 Flags</h3><table><thead><tr><th>Flag</th><th>Details</th><th>Time</th></tr></thead><tbody>' +
      data.flags.map(f => '<tr><td><span class="badge badge-red">' + escapeHtml(f.flag) + '</span></td><td style="font-size:12px;max-width:300px;overflow:hidden;text-overflow:ellipsis">' + escapeHtml(f.details) + '</td><td style="font-size:12px">' + new Date(f.created_at).toLocaleString() + '</td></tr>').join('') +
      '</tbody></table>';
  }

  if (data.activity && data.activity.length > 0) {
    html += '<h3 style="margin:16px 0 8px">📜 Recent Activity</h3><table><thead><tr><th>Type</th><th>Amount</th><th>Reason</th><th>Time</th></tr></thead><tbody>' +
      data.activity.map(a => {
        const amtColor = a.amount > 0 ? 'var(--green)' : a.amount < 0 ? 'var(--red)' : 'var(--dim)';
        const sign = a.amount > 0 ? '+' : '';
        return '<tr><td><span class="badge badge-purple">' + escapeHtml(a.source_type) + '</span></td><td style="color:' + amtColor + ';font-weight:600">' + sign + a.amount + '</td><td>' + escapeHtml(a.reason) + '</td><td style="font-size:12px">' + new Date(a.created_at).toLocaleString() + '</td></tr>';
      }).join('') + '</tbody></table>';
  }

  // --- Admin Controls ---
  html += '<h3 style="margin:24px 0 12px">⚙️ Admin Controls</h3>';

  // Adjust buds
  html += '<div class="card" style="margin-bottom:12px">';
  html += '<h2>Adjust Buds</h2>';
  html += '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">';
  html += '<input type="number" id="admin-ticket-amount" placeholder="Amount (+/-)" style="background:var(--bg);border:1px solid var(--border);color:var(--text);padding:8px 12px;border-radius:6px;width:120px;font-size:14px" />';
  html += '<input type="text" id="admin-ticket-reason" placeholder="Reason (optional)" style="background:var(--bg);border:1px solid var(--border);color:var(--text);padding:8px 12px;border-radius:6px;flex:1;min-width:150px;font-size:14px" />';
  html += '<button class="admin-btn admin-btn-accent" onclick="adminAdjustTickets(\\'' + userId + '\\')">Apply</button>';
  html += '</div>';
  html += '<div style="display:flex;gap:8px;align-items:center;margin-top:8px;flex-wrap:wrap">';
  html += '<span style="font-size:12px;color:var(--dim)">Or set exact balance:</span>';
  html += '<input type="number" id="admin-set-balance" placeholder="Exact balance" min="0" style="background:var(--bg);border:1px solid var(--border);color:var(--text);padding:8px 12px;border-radius:6px;width:120px;font-size:14px" />';
  html += '<button class="admin-btn admin-btn-accent" onclick="adminSetBalance(\\'' + userId + '\\')">Set</button>';
  html += '</div></div>';

  // Quick actions
  html += '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px">';
  html += '<button class="admin-btn admin-btn-red" onclick="adminResetTickets(\\'' + userId + '\\')">Reset Buds to 0</button>';
  html += '<button class="admin-btn admin-btn-blue" onclick="adminResetAccrued(\\'' + userId + '\\')">Reset Accrued</button>';
  html += '<button class="admin-btn admin-btn-yellow" onclick="adminResetKeepalive(\\'' + userId + '\\')">Reset Keep-Alive</button>';
  html += '<button class="admin-btn admin-btn-yellow" onclick="adminResetAnomaly(\\'' + userId + '\\')">Reset Anomaly</button>';
  html += '<button class="admin-btn admin-btn-red" onclick="adminKickVc(\\'' + userId + '\\')">Remove from VC Tracking</button>';
  html += '</div>';

  // Add flag
  html += '<div class="card" style="margin-bottom:12px">';
  html += '<h2>Add Flag</h2>';
  html += '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">';
  html += '<input type="text" id="admin-flag-name" placeholder="Flag name" style="background:var(--bg);border:1px solid var(--border);color:var(--text);padding:8px 12px;border-radius:6px;width:150px;font-size:14px" />';
  html += '<input type="text" id="admin-flag-details" placeholder="Details" style="background:var(--bg);border:1px solid var(--border);color:var(--text);padding:8px 12px;border-radius:6px;flex:1;min-width:150px;font-size:14px" />';
  html += '<button class="admin-btn admin-btn-accent" onclick="adminAddFlag(\\'' + userId + '\\')">Add</button>';
  html += '</div>';
  if (data.flags && data.flags.length > 0) {
    html += '<button class="admin-btn admin-btn-red" style="margin-top:8px" onclick="adminClearFlags(\\'' + userId + '\\')">Clear All Flags (' + data.flags.length + ')</button>';
  }
  html += '</div>';

  body.innerHTML = html;
  modal.classList.add('active');
}

function closeModal() {
  document.getElementById('user-modal').classList.remove('active');
}
document.getElementById('user-modal').addEventListener('click', e => {
  if (e.target === document.getElementById('user-modal')) closeModal();
});

// --- Admin helper functions ---
async function adminPost(path, body) {
  const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return r.json();
}

function adminToast(msg, ok) {
  const t = document.createElement('div');
  t.textContent = msg;
  t.style.cssText = 'position:fixed;bottom:24px;right:24px;padding:12px 20px;border-radius:8px;font-size:14px;font-weight:500;z-index:200;transition:opacity 0.3s;color:#fff;background:' + (ok ? 'var(--green)' : 'var(--red)');
  document.body.appendChild(t);
  setTimeout(() => { t.style.opacity = '0'; setTimeout(() => t.remove(), 300); }, 2500);
}

async function adminAdjustTickets(userId) {
  const amount = parseInt(document.getElementById('admin-ticket-amount').value);
  const reason = document.getElementById('admin-ticket-reason').value || 'Admin adjustment';
  if (isNaN(amount) || amount === 0) return adminToast('Enter a non-zero amount', false);
  const d = await adminPost('/api/admin/adjust-tickets', { userId, amount, reason });
  if (d.ok) { adminToast((amount > 0 ? '+' : '') + amount + ' buds applied (balance: ' + d.balance + ')', true); showUser(userId); }
  else adminToast('Error: ' + d.error, false);
}

async function adminSetBalance(userId) {
  const balance = parseInt(document.getElementById('admin-set-balance').value);
  if (isNaN(balance) || balance < 0) return adminToast('Enter a non-negative balance', false);
  const d = await adminPost('/api/admin/set-balance', { userId, balance });
  if (d.ok) { adminToast('Balance set to ' + d.balance + ' (delta: ' + (d.delta > 0 ? '+' : '') + d.delta + ')', true); showUser(userId); }
  else adminToast('Error: ' + d.error, false);
}

async function adminResetAccrued(userId) {
  if (!confirm('Reset accrued speech ms for this user?')) return;
  const d = await adminPost('/api/admin/reset-accrued', { userId });
  if (d.ok) { adminToast('Accrued reset (was ' + d.prevMs + 'ms)', true); showUser(userId); }
  else adminToast('Error: ' + d.error, false);
}

async function adminAddFlag(userId) {
  const flag = document.getElementById('admin-flag-name').value || 'admin-note';
  const details = document.getElementById('admin-flag-details').value || '';
  const d = await adminPost('/api/admin/add-flag', { userId, flag, details });
  if (d.ok) { adminToast('Flag "' + flag + '" added', true); showUser(userId); }
  else adminToast('Error: ' + d.error, false);
}

async function adminClearFlags(userId) {
  if (!confirm('Clear ALL flags for this user?')) return;
  const d = await adminPost('/api/admin/clear-flags', { userId });
  if (d.ok) { adminToast(d.deleted + ' flags cleared', true); showUser(userId); }
  else adminToast('Error: ' + d.error, false);
}

async function adminResetKeepalive(userId) {
  const d = await adminPost('/api/admin/reset-keepalive', { userId });
  if (d.ok) { adminToast('Keep-alive reset', true); showUser(userId); }
  else adminToast('Error: ' + d.error, false);
}

async function adminResetAnomaly(userId) {
  const d = await adminPost('/api/admin/reset-anomaly', { userId });
  if (d.ok) { adminToast('Anomaly data cleared', true); showUser(userId); }
  else adminToast('Error: ' + d.error, false);
}

async function adminKickVc(userId) {
  if (!confirm('Remove this user from VC tracking? Their pending credit will be lost.')) return;
  const d = await adminPost('/api/admin/kick-from-vc', { userId });
  if (d.ok) { adminToast('Removed from VC tracking', true); showUser(userId); }
  else adminToast('Error: ' + d.error, false);
}

// --- Giveaway admin functions ---
async function gaCreate() {
  const title = document.getElementById('ga-title').value.trim();
  const durationMinutes = parseInt(document.getElementById('ga-duration').value);
  const entryCost = parseInt(document.getElementById('ga-cost').value) || 1;
  const maxWinners = parseInt(document.getElementById('ga-winners').value) || 1;
  if (!title) return adminToast('Enter a giveaway title', false);
  if (!durationMinutes || durationMinutes < 1) return adminToast('Enter duration in minutes', false);
  const d = await adminPost('/api/admin/giveaway/create', { title, durationMinutes, entryCost, maxWinners });
  if (d.ok) {
    adminToast('Giveaway #' + d.giveaway.id + ' created!', true);
    document.getElementById('ga-title').value = '';
    document.getElementById('ga-duration').value = '';
    refresh();
  } else adminToast('Error: ' + d.reason || d.error, false);
}

async function gaEnd(id) {
  if (!confirm('End giveaway #' + id + ' and draw winners now?')) return;
  const d = await adminPost('/api/admin/giveaway/end', { giveawayId: id });
  if (d.ok) {
    const w = d.winners && d.winners.length > 0 ? d.winners.join(', ') : 'none';
    adminToast('Giveaway #' + id + ' ended! Winners: ' + w, true);
    refresh();
  } else adminToast('Error: ' + (d.reason || d.error), false);
}

async function gaCancel(id) {
  if (!confirm('Cancel giveaway #' + id + '? All entry buds will be refunded.')) return;
  const d = await adminPost('/api/admin/giveaway/cancel', { giveawayId: id });
  if (d.ok) {
    adminToast('Giveaway #' + id + ' cancelled. ' + d.refundedBuds + ' buds refunded.', true);
    refresh();
  } else adminToast('Error: ' + (d.reason || d.error), false);
}

async function gaAddTime(id) {
  const mins = prompt('Add minutes to giveaway #' + id + ' (negative to subtract):');
  if (mins == null) return;
  const n = parseInt(mins);
  if (isNaN(n) || n === 0) return adminToast('Enter a non-zero number of minutes', false);
  const d = await adminPost('/api/admin/giveaway/modify', { giveawayId: id, addMinutes: n });
  if (d.ok) {
    adminToast((n > 0 ? '+' : '') + n + ' minutes applied to giveaway #' + id, true);
    refresh();
  } else adminToast('Error: ' + (d.reason || d.error), false);
}

async function gaReroll(id) {
  const count = prompt('How many winners to reroll?', '1');
  if (count == null) return;
  const n = parseInt(count) || 1;
  const d = await adminPost('/api/admin/giveaway/reroll', { giveawayId: id, count: n });
  if (d.ok) {
    const w = d.winners && d.winners.length > 0 ? d.winners.join(', ') : 'none';
    adminToast('Reroll winners: ' + w, true);
    refresh();
  } else adminToast('Error: ' + (d.reason || d.error), false);
}

async function adminResetTickets(uid) {
  if (!confirm('Reset ALL buds for this user to 0?')) return;
  const d = await adminPost('/api/admin/reset-tickets', { userId: uid });
  if (d.ok) {
    adminToast('Buds reset. Previous: ' + (d.previous || 0), true);
    openUserModal(uid);
  } else adminToast('Error: ' + d.error, false);
}

async function adminResetAllTickets() {
  if (!confirm('This will reset EVERY user bud balance to 0. Are you sure?')) return;
  if (!confirm('Really? This cannot be undone.')) return;
  const d = await adminPost('/api/admin/reset-all-tickets', { userId: 'bulk' });
  if (d.ok) {
    adminToast('All buds reset. ' + d.usersReset + ' users affected.', true);
    refresh();
  } else adminToast('Error: ' + d.error, false);
}

refresh();
refreshTimer = setInterval(refresh, 3000);
</script>
</body>
</html>`;
  }
}
