
import "dotenv/config";
import express from "express";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import cors from "cors";
import helmet from "helmet";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { WebSocketServer, WebSocket } from "ws";
import { rateLimit } from "express-rate-limit";
import { pool, query, initDb } from "./db.js";
import { groundedAnswer, moderateChat } from "./ai.js";
import { startSimulator } from "./simulator.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true });

const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
  console.warn("JWT_SECRET is not set. Set it before public deployment.");
}

app.use(helmet({ contentSecurityPolicy: false }));
app.use(cors({ origin: process.env.CORS_ORIGIN || true }));
app.use(express.json({ limit: "20kb" }));

function signToken(user) {
  return jwt.sign(
    { sub: String(user.id), role: user.role, name: user.name },
    JWT_SECRET,
    { expiresIn: "7d" }
  );
}

function auth(required = true) {
  return (req, res, next) => {
    const header = req.headers.authorization || "";

    if (!header.startsWith("Bearer ")) {
      if (!required) return next();
      return res.status(401).json({ error: "Authentication required" });
    }

    try {
      req.user = jwt.verify(header.slice(7), JWT_SECRET);
      next();
    } catch {
      return res.status(401).json({ error: "Invalid or expired token" });
    }
  };
}

function admin(req, res, next) {
  if (req.user?.role !== "admin") {
    return res.status(403).json({ error: "Admin role required" });
  }
  next();
}

function validMatch(req, res, next) {
  if (!/^[a-zA-Z0-9_-]{1,60}$/.test(req.params.id)) {
    return res.status(400).json({ error: "Invalid match id" });
  }
  next();
}

// WebSocket connections
const clients = new Map();

function broadcast(matchId, payload) {
  const peers = clients.get(matchId);
  if (!peers) return;

  const message = JSON.stringify(payload);

  for (const ws of peers) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(message);
    }
  }
}

const sendBall = (matchId) => (payload) => broadcast(matchId, payload);

// Health check
app.get("/api/health", async (_req, res) => {
  try {
    await query("SELECT 1");
    res.json({ status: "ok" });
  } catch {
    res.status(503).json({ status: "unavailable" });
  }
});

// Signup
app.post("/api/auth/signup", async (req, res) => {
  try {
    const { email, password, name } = req.body || {};

    if (
      !email ||
      !password ||
      !name ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      String(password).length < 8 ||
      String(name).trim().length < 2
    ) {
      return res.status(400).json({
        error: "Valid email, name and password (8+ chars) are required"
      });
    }

    const hash = await bcrypt.hash(password, 12);

    const result = await query(
      `INSERT INTO users(email,password_hash,name,role)
       VALUES($1,$2,$3,'fan')
       RETURNING id,email,name,role`,
      [email.toLowerCase().trim(), hash, name.trim()]
    );

    const user = result.rows[0];

    res.status(201).json({
      token: signToken(user),
      user
    });
  } catch (error) {
    if (error.code === "23505") {
      return res.status(409).json({ error: "Email already registered" });
    }

    res.status(500).json({ error: "Could not create account" });
  }
});

// Login
app.post("/api/auth/login", async (req, res) => {
  const { email, password } = req.body || {};

  if (!email || !password) {
    return res.status(400).json({
      error: "Email and password are required"
    });
  }

  const result = await query(
    "SELECT id,email,name,role,password_hash FROM users WHERE email=$1",
    [email.toLowerCase().trim()]
  );

  const user = result.rows[0];

  if (!user || !(await bcrypt.compare(password, user.password_hash))) {
    return res.status(401).json({
      error: "Invalid email or password"
    });
  }

  delete user.password_hash;

  res.json({
    token: signToken(user),
    user
  });
});

// List matches
app.get("/api/matches", async (_req, res) => {
  const result = await query(
    `SELECT id,title,status,batting_team,bowling_team,innings
     FROM matches ORDER BY created_at DESC`
  );

  res.json({ matches: result.rows });
});

// Get score for the latest innings
async function getScore(matchId) {
  const current = await query(
    `SELECT COALESCE(MAX(innings),1)::int AS innings
     FROM balls WHERE match_id=$1`,
    [matchId]
  );

  const innings = current.rows[0].innings;

  const result = await query(
    `SELECT
       COALESCE(SUM(runs+extras),0)::int AS runs,
       COALESCE(SUM(wickets),0)::int AS wickets,
       COUNT(*) FILTER (WHERE legal=true)::int AS legal_balls
     FROM balls
     WHERE match_id=$1 AND innings=$2`,
    [matchId, innings]
  );

  const s = result.rows[0];

  const rate = s.legal_balls
    ? (s.runs / (s.legal_balls / 6)).toFixed(2)
    : "0.00";

  return {
    innings,
    totalRuns: s.runs,
    wickets: s.wickets,
    legalBalls: s.legal_balls,
    overs: `${Math.floor(s.legal_balls / 6)}.${s.legal_balls % 6}`,
    runRate: rate
  };
}

// Ball history
app.get("/api/matches/:id/balls", validMatch, async (req, res) => {
  const since = Math.max(
    0,
    Number.parseInt(req.query.since || "0", 10) || 0
  );

  const result = await query(
    `SELECT * FROM balls
     WHERE match_id=$1 AND seq>$2
     ORDER BY seq ASC LIMIT 2000`,
    [req.params.id, since]
  );

  res.json({ balls: result.rows });
});

// Scoreboard
app.get("/api/matches/:id/score", validMatch, async (req, res) => {
  const match = await query(
    "SELECT * FROM matches WHERE id=$1",
    [req.params.id]
  );

  if (!match.rowCount) {
    return res.status(404).json({ error: "Match not found" });
  }

  const score = await getScore(req.params.id);

  const top = await query(
    `SELECT batter AS name, SUM(runs)::int AS runs
     FROM balls
     WHERE match_id=$1 AND innings=$2
     GROUP BY batter
     ORDER BY runs DESC
     LIMIT 1`,
    [req.params.id, score.innings]
  );

  res.json({
    match: match.rows[0],
    ...score,
    topScorer: top.rows[0] || null
  });
});

// Predictions
app.post(
  "/api/matches/:id/predictions",
  auth(),
  validMatch,
  async (req, res) => {
    const { innings, over, bucket } = req.body || {};

    if (
      !Number.isInteger(innings) ||
      innings < 1 ||
      !Number.isInteger(over) ||
      over < 0 ||
      !["0-5", "6-10", "11+"].includes(bucket)
    ) {
      return res.status(400).json({
        error: "innings, over and a valid bucket are required"
      });
    }

    const started = await query(
      `SELECT 1 FROM balls
       WHERE match_id=$1 AND innings=$2 AND over_number=$3
       LIMIT 1`,
      [req.params.id, innings, over]
    );

    if (started.rowCount) {
      return res.status(409).json({
        error: "Predictions are locked once the over starts"
      });
    }

    try {
      const result = await query(
        `INSERT INTO predictions(match_id,user_id,innings,over_number,bucket)
         VALUES($1,$2,$3,$4,$5)
         RETURNING id,innings,over_number,bucket,points,scored`,
        [req.params.id, req.user.sub, innings, over, bucket]
      );

      res.status(201).json({
        prediction: result.rows[0]
      });
    } catch (error) {
      if (error.code === "23505") {
        return res.status(409).json({
          error: "You already predicted this over"
        });
      }
      throw error;
    }
  }
);

// Leaderboard
app.get("/api/matches/:id/leaderboard", validMatch, async (req, res) => {
  const result = await query(
    `SELECT u.id,u.name,
       COALESCE(SUM(p.points),0)::int AS points,
       COUNT(p.id)::int AS predictions
     FROM users u
     JOIN predictions p ON p.user_id=u.id
     WHERE p.match_id=$1
     GROUP BY u.id,u.name
     ORDER BY points DESC,u.name ASC
     LIMIT 50`,
    [req.params.id]
  );

  res.json({ leaderboard: result.rows });
});

// Chat rate limiter
const chatLimiter = rateLimit({
  windowMs: 10_000,
  limit: 5,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  keyGenerator: (req) => `${req.user?.sub || req.ip}:${req.params.id}`,
  message: {
    error: "Chat rate limit: maximum 5 messages per 10 seconds"
  }
});

// Send chat message
app.post(
  "/api/matches/:id/chat",
  auth(),
  validMatch,
  chatLimiter,
  async (req, res) => {
    const text = String(req.body?.text || "").trim();

    if (!text || text.length > 500) {
      return res.status(400).json({
        error: "Message must be 1–500 characters"
      });
    }

    if (!(await moderateChat(text))) {
      return res.status(422).json({
        error: "Message blocked by AI moderation"
      });
    }

    const user = await query(
      "SELECT name FROM users WHERE id=$1",
      [req.user.sub]
    );

    const saved = await query(
      `INSERT INTO chat_messages(match_id,user_id,user_name,text)
       VALUES($1,$2,$3,$4)
       RETURNING id,match_id,user_id,user_name,text,created_at`,
      [req.params.id, req.user.sub, user.rows[0]?.name || "Fan", text]
    );

    broadcast(req.params.id, {
      type: "chat",
      ...saved.rows[0]
    });

    res.status(201).json({
      message: saved.rows[0]
    });
  }
);

// Chat history
app.get("/api/matches/:id/chat", validMatch, async (req, res) => {
  const result = await query(
    `SELECT id,user_name,text,created_at
     FROM chat_messages
     WHERE match_id=$1
     ORDER BY id DESC LIMIT 50`,
    [req.params.id]
  );

  res.json({
    messages: result.rows.reverse()
  });
});

// Ask AI - grounded in current innings data
app.post(
  "/api/matches/:id/ask",
  auth(),
  validMatch,
  async (req, res) => {
    const question = String(req.body?.question || "").trim();

    if (!question || question.length > 500) {
      return res.status(400).json({
        error: "Question must be 1–500 characters"
      });
    }

    const match = await query(
      "SELECT * FROM matches WHERE id=$1",
      [req.params.id]
    );

    if (!match.rowCount) {
      return res.status(404).json({
        error: "Match not found"
      });
    }

    const score = await getScore(req.params.id);

    const [balls, top] = await Promise.all([
      query(
        `SELECT over_number,ball_number,batter,runs,wickets
         FROM balls
         WHERE match_id=$1 AND innings=$2
         ORDER BY seq DESC LIMIT 36`,
        [req.params.id, score.innings]
      ),

      query(
        `SELECT batter AS name, SUM(runs)::int AS runs
         FROM balls
         WHERE match_id=$1 AND innings=$2
         GROUP BY batter
         ORDER BY runs DESC LIMIT 1`,
        [req.params.id, score.innings]
      )
    ]);

    const answer = await groundedAnswer(question, {
      match: match.rows[0],
      ...score,
      topScorer: top.rows[0] || null,
      balls: balls.rows.reverse()
    });

    res.json({ answer });
  }
);

// Admin simulator trigger
app.post(
  "/api/matches/:id/simulate",
  auth(),
  admin,
  validMatch,
  async (req, res) => {
    broadcast(req.params.id, {
      type: "simulator",
      status: "admin_triggered"
    });

    res.json({
      status: "simulator_running"
    });
  }
);

// Frontend static files
app.use(express.static(path.join(__dirname, "../public")));

app.get("*", (_req, res) => {
  res.sendFile(path.join(__dirname, "../public/index.html"));
});

// WebSocket upgrade
server.on("upgrade", async (request, socket, head) => {
  try {
    const url = new URL(
      request.url,
      `http://${request.headers.host}`
    );

    if (url.pathname !== "/ws") {
      return socket.destroy();
    }

    const matchId = url.searchParams.get("matchId") || "demo";

    const since = Math.max(
      0,
      Number.parseInt(url.searchParams.get("since") || "0", 10) || 0
    );

    if (!/^[a-zA-Z0-9_-]{1,60}$/.test(matchId)) {
      return socket.destroy();
    }

    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit("connection", ws, request, matchId, since);
    });
  } catch {
    socket.destroy();
  }
});

// WebSocket connection and replay
wss.on("connection", async (ws, _request, matchId, since) => {
  if (!clients.has(matchId)) {
    clients.set(matchId, new Set());
  }

  const peers = clients.get(matchId);
  peers.add(ws);

  ws.send(JSON.stringify({
    type: "ready",
    matchId
  }));

  try {
    const replay = await query(
      `SELECT * FROM balls
       WHERE match_id=$1 AND seq>$2
       ORDER BY seq ASC LIMIT 5000`,
      [matchId, since]
    );

    for (const ball of replay.rows) {
      if (ws.readyState !== WebSocket.OPEN) break;

      ws.send(JSON.stringify({
        type: "ball",
        ...ball
      }));
    }

    ws.send(JSON.stringify({
      type: "replay_complete",
      lastSeq: replay.rows.at(-1)?.seq || since
    }));
  } catch {
    ws.send(JSON.stringify({
      type: "error",
      message: "Replay unavailable; reconnect to retry"
    }));
  }

  ws.on("close", () => {
    peers.delete(ws);
    if (!peers.size) clients.delete(matchId);
  });

  ws.on("error", () => {
    peers.delete(ws);
  });
});

// Server startup
const port = Number(process.env.PORT || 3000);

await initDb();

if (process.env.ADMIN_EMAIL && process.env.ADMIN_PASSWORD) {
  const email = process.env.ADMIN_EMAIL.toLowerCase().trim();

  const exists = await query(
    "SELECT id FROM users WHERE email=$1",
    [email]
  );

  if (!exists.rowCount) {
    const hash = await bcrypt.hash(
      process.env.ADMIN_PASSWORD,
      12
    );

    await query(
      `INSERT INTO users(email,password_hash,name,role)
       VALUES($1,$2,'Match Admin','admin')`,
      [email, hash]
    );

    console.log(`Admin account provisioned for ${email}`);
  }
}

server.listen(port, () => {
  console.log(`Krikbuzz Live listening on ${port}`);
});

startSimulator(sendBall("demo"));

process.on("SIGTERM", async () => {
  await pool.end();
  server.close(() => process.exit(0));
});
