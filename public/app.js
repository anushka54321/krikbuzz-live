
const API = "";
const MATCH = "demo";

const state = {
  token: localStorage.getItem("krikbuzz_token"),
  user: JSON.parse(localStorage.getItem("krikbuzz_user") || "null"),
  seq: 0,
  bucket: null,
  authMode: "login",
  ws: null,
  reconnectTimer: null
};

const $ = (id) => document.getElementById(id);

const headers = () => ({
  "Content-Type": "application/json",
  ...(state.token ? { Authorization: `Bearer ${state.token}` } : {})
});

async function api(path, options = {}) {
  const response = await fetch(`${API}${path}`, {
    ...options,
    headers: { ...headers(), ...(options.headers || {}) }
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(data.error || `Request failed (${response.status})`);
  }

  return data;
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, c => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[c]));
}

function setTab(name) {
  document.querySelectorAll(".tab").forEach(b =>
    b.classList.toggle("active", b.dataset.tab === name)
  );

  document.querySelectorAll(".tab-panel").forEach(p =>
    p.classList.toggle("active", p.id === `panel-${name}`)
  );
}

document.querySelectorAll(".tab").forEach(b =>
  b.addEventListener("click", () => setTab(b.dataset.tab))
);

document.querySelectorAll("[data-switch]").forEach(b =>
  b.addEventListener("click", () => setTab(b.dataset.switch))
);

function authUi() {
  $("auth-open").textContent = state.user
    ? state.user.name.split(" ")[0]
    : "Sign in";

  $("predict-submit").disabled = !state.user || !state.bucket;

  $("predict-submit").textContent = state.user
    ? "Lock my prediction"
    : "Sign in to predict";
}

function openAuth() {
  $("auth-modal").classList.remove("hidden");
  $("auth-error").textContent = "";
}

$("auth-open").addEventListener("click", () =>
  state.user ? logout() : openAuth()
);

$("auth-close").addEventListener("click", () =>
  $("auth-modal").classList.add("hidden")
);

$("auth-toggle").addEventListener("click", () => {
  state.authMode = state.authMode === "login" ? "signup" : "login";

  $("auth-title").textContent =
    state.authMode === "login" ? "Sign in" : "Create account";

  $("auth-submit").textContent =
    state.authMode === "login" ? "Sign in" : "Create account";

  $("name-wrap").classList.toggle(
    "hidden",
    state.authMode === "login"
  );

  $("auth-toggle").textContent =
    state.authMode === "login"
      ? "New here? Create an account"
      : "Already have an account? Sign in";
});

function logout() {
  state.token = null;
  state.user = null;

  localStorage.removeItem("krikbuzz_token");
  localStorage.removeItem("krikbuzz_user");

  authUi();
}

$("auth-form").addEventListener("submit", async e => {
  e.preventDefault();
  $("auth-error").textContent = "";

  try {
    const body = {
      email: $("email").value,
      password: $("password").value
    };

    if (state.authMode === "signup") {
      body.name = $("name").value;
    }

    const data = await api(
      `/api/auth/${state.authMode === "signup" ? "signup" : "login"}`,
      {
        method: "POST",
        body: JSON.stringify(body)
      }
    );

    state.token = data.token;
    state.user = data.user;

    localStorage.setItem("krikbuzz_token", state.token);
    localStorage.setItem("krikbuzz_user", JSON.stringify(state.user));

    $("auth-modal").classList.add("hidden");

    authUi();
    loadLeaderboard();
    loadChat();

  } catch (err) {
    $("auth-error").textContent = err.message;
  }
});

function addBall(ball, prepend = true) {
  if (!ball.seq || ball.seq <= state.seq) return;

  state.seq = Number(ball.seq);
  localStorage.setItem("krikbuzz_seq", String(state.seq));

  const row = document.createElement("div");
  row.className = "ball-row";
  row.dataset.seq = ball.seq;

  const label = `${ball.over_number}.${ball.ball_number}`;

  const runs =
    Number(ball.runs || 0) + Number(ball.extras || 0);

  const result = ball.wickets
    ? "WICKET"
    : ball.extras
      ? `${runs} EX`
      : runs === 0
        ? "DOT"
        : `${runs} RUN${runs === 1 ? "" : "S"}`;

  row.innerHTML = `
    <div class="ball-over">${label}</div>
    <div class="ball-copy">
      <strong>${escapeHtml(result)}</strong>
      <small>${escapeHtml(ball.batter)} · ${escapeHtml(ball.bowler)}</small>
      <small class="commentary">
        ${escapeHtml(ball.commentary || "Delivery recorded")}
      </small>
    </div>
    <div class="ball-runs ${ball.wickets ? "wicket" : ""}">
      ${ball.wickets ? "W" : `+${runs}`}
    </div>
  `;

  const feed = $("feed");

  feed.querySelector(".empty")?.remove();

  if (prepend) {
    feed.prepend(row);
  } else {
    feed.append(row);
  }

  while (feed.children.length > 60) {
    feed.lastElementChild.remove();
  }

  refreshScore();
}

async function refreshScore() {
  try {
    const data = await api(`/api/matches/${MATCH}/score`);

    $("score").textContent =
      `${data.totalRuns}/${data.wickets}`;

    $("overs").textContent = `${data.overs} overs`;
    $("rr").textContent = data.runRate;

    // Automatically update innings label
    const inningsLabel = $("innings-label");

    if (inningsLabel) {
      inningsLabel.textContent =
        Number(data.innings) === 2
          ? "2ND INNINGS"
          : "1ST INNINGS";
    }

    $("last-update").textContent =
      `Updated ${new Date().toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit"
      })}`;

  } catch (err) {
    console.error("Score refresh error:", err.message);
  }
}

function connect() {
  if (state.ws) {
    state.ws.onclose = null;
    state.ws.close();
  }

  const protocol =
    location.protocol === "https:" ? "wss:" : "ws:";

  const ws = new WebSocket(
    `${protocol}//${location.host}/ws?matchId=${MATCH}&since=${state.seq}`
  );

  state.ws = ws;

  ws.onopen = () => {
    $("connection").textContent = "Live connection";
    $("connection").classList.add("online");
  };

  ws.onmessage = event => {
    const data = JSON.parse(event.data);

    if (data.type === "ball") {
      addBall(data);
    }

    if (data.type === "commentary") {
      const row = document.querySelector(
        `[data-seq="${data.seq}"] .commentary`
      );

      if (row) {
        row.textContent = data.commentary;
      }
    }

    if (data.type === "chat") {
      addChat(data, false);
    }
  };

  ws.onclose = () => {
    $("connection").textContent = "Reconnecting…";
    $("connection").classList.remove("online");

    clearTimeout(state.reconnectTimer);

    state.reconnectTimer = setTimeout(connect, 1500);
  };

  ws.onerror = () => ws.close();
}

async function loadHistory() {
  try {
    // Reset old browser sequence and rebuild from server history
    state.seq = 0;
    localStorage.setItem("krikbuzz_seq", "0");

    const data = await api(
      `/api/matches/${MATCH}/balls?since=0`
    );

    const currentInnings = data.balls.length
  ? Math.max(...data.balls.map(ball => Number(ball.innings)))
  : 1;

  data.balls
  .filter(ball => Number(ball.innings) === currentInnings)
  .slice(-60)
  .forEach(ball => addBall(ball, true));

  } catch (err) {
    $("feed").innerHTML =
      `<div class="empty">${escapeHtml(err.message)}</div>`;
  }
}

document.querySelectorAll(".bucket").forEach(button => {
  button.addEventListener("click", () => {
    state.bucket = button.dataset.bucket;

    document.querySelectorAll(".bucket").forEach(b =>
      b.classList.toggle("selected", b === button)
    );

    authUi();
  });
});

$("predict-submit").addEventListener("click", async () => {
  if (!state.user) return openAuth();

  if (!state.bucket) {
    $("predict-status").textContent =
      "Please select a runs bucket first.";
    return;
  }

  try {
    const score = await api(
      `/api/matches/${MATCH}/score`
    );

    const innings = Number(score.innings || 1);
    const nextOver = Math.ceil(score.legalBalls / 6);

    await api(`/api/matches/${MATCH}/predictions`, {
      method: "POST",
      body: JSON.stringify({
        innings,
        over: nextOver,
        bucket: state.bucket
      })
    });

    $("predict-status").textContent =
      `Locked in for innings ${innings}, over ${nextOver}! Good luck.`;

    $("predict-submit").disabled = true;

    loadLeaderboard();

  } catch (err) {
    $("predict-status").textContent = err.message;
  }
});

async function loadLeaderboard() {
  try {
    const data = await api(
      `/api/matches/${MATCH}/leaderboard`
    );

    $("leaderboard").innerHTML =
      data.leaderboard.length
        ? data.leaderboard.map((u, i) => `
            <div class="rank-row">
              <span class="rank">#${i + 1}</span>
              <strong>
                ${escapeHtml(u.name)}<br>
                <small>${u.predictions} predictions</small>
              </strong>
              <span class="points">${u.points} pts</span>
            </div>
          `).join("")
        : `<div class="empty">No predictions scored yet.</div>`;

  } catch (err) {
    console.error("Leaderboard error:", err.message);
  }
}

function addChat(message, prepend = true) {
  const list = $("chat-list");

  list.querySelector(".empty")?.remove();

  const div = document.createElement("div");
  div.className = "chat-message";

  div.innerHTML = `
    <b>${escapeHtml(message.user_name || "Fan")}</b>
    ${escapeHtml(message.text)}
    <time>
      ${new Date(message.created_at || Date.now()).toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit"
      })}
    </time>
  `;

  if (prepend) {
    list.append(div);
  } else {
    list.append(div);
  }

  list.scrollTop = list.scrollHeight;
}

async function loadChat() {
  try {
    const data = await api(`/api/matches/${MATCH}/chat`);

    $("chat-list").innerHTML = "";

    data.messages.forEach(m => addChat(m));

  } catch (err) {
    console.error("Chat loading error:", err.message);
  }
}

$("chat-form").addEventListener("submit", async e => {
  e.preventDefault();

  if (!state.user) return openAuth();

  const message = $("chat-input").value.trim();

  if (!message) return;

  try {
    await api(`/api/matches/${MATCH}/chat`, {
      method: "POST",
      body: JSON.stringify({ text: message })
    });

    $("chat-input").value = "";

  } catch (err) {
    alert(err.message);
  }
});

$("ask-form").addEventListener("submit", async e => {
  e.preventDefault();

  if (!state.user) return openAuth();

  const question = $("ask-input").value.trim();

  if (!question) return;

  $("answer").textContent =
    "Checking recorded match data…";

  try {
    const data = await api(`/api/matches/${MATCH}/ask`, {
      method: "POST",
      body: JSON.stringify({ question })
    });

    $("answer").textContent = data.answer;

  } catch (err) {
    $("answer").textContent = err.message;
  }
});

// Initial setup
authUi();

loadHistory().then(() => {
  connect();
});

refreshScore();
loadLeaderboard();
loadChat();

setInterval(() => {
  refreshScore();
  loadLeaderboard();
}, 10000);