const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";

async function askModel(system, user, fallback) {
  if (!process.env.GROQ_API_KEY) return fallback;
  try {
    const response = await fetch(GROQ_URL, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${process.env.GROQ_API_KEY}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        model: process.env.GROQ_MODEL || "llama-3.3-70b-versatile",
        temperature: 0.2,
        max_tokens: 140,
        messages: [{ role: "system", content: system }, { role: "user", content: user }]
      }),
      signal: AbortSignal.timeout(5000)
    });
    if (!response.ok) throw new Error(`AI provider returned ${response.status}`);
    const data = await response.json();
    return data.choices?.[0]?.message?.content?.trim() || fallback;
  } catch (error) {
    console.error("AI request failed:", error.message);
    return fallback;
  }
}

export function ballCommentary(ball) {
  const facts = `Over ${ball.over_number}.${ball.ball_number}: ${ball.batter} scored ${ball.runs} run(s); extras ${ball.extras}; wickets ${ball.wickets}.`;
  return askModel(
    "Write one short cricket commentary line using ONLY the supplied delivery facts. Do not infer match context, player form, intent, or statistics. Never add facts.",
    facts,
    facts
  );
}

export async function moderateChat(message) {
  const normalized = message.toLowerCase();
  const blocked = [
    /\b(kill yourself|go die)\b/i,
    /\b(fuck you|motherfucker)\b/i,
    /\b(n[i1]gg[ae]r|chutiya|bhenchod|madarchod)\b/i,
    /\b(threaten to|i will hurt you)\b/i
  ];
  if (blocked.some((pattern) => pattern.test(normalized))) return false;
  if (!process.env.GROQ_API_KEY) return true;
  const result = await askModel(
    "You are a strict sports chat safety classifier. Reply with exactly ALLOW or BLOCK. Block targeted harassment, threats, slurs, sexual abuse, and hateful abuse. Allow normal sports banter.",
    message,
    "ALLOW"
  );
  return result.toUpperCase().startsWith("ALLOW");
}

export async function groundedAnswer(question, stats) {
  if (!stats || !stats.balls?.length) return "I don't have enough recorded match data to answer that yet.";
  const data = {
    battingTeam: stats.match.batting_team,
    totalRuns: stats.totalRuns,
    wickets: stats.wickets,
    legalBalls: stats.legalBalls,
    runRate: stats.runRate,
    topScorer: stats.topScorer,
    balls: stats.balls.slice(-36).map(b => ({
      over: `${b.over_number}.${b.ball_number}`,
      batter: b.batter, runs: b.runs, wickets: b.wickets
    }))
  };
  return askModel(
    "Answer cricket questions using ONLY the JSON data supplied by the user. If the requested fact is absent, say: I can't answer that from the recorded match data. Never calculate or invent missing player or match facts. Be concise.",
    JSON.stringify({ question, recorded_match_data: data }),
    deterministicAnswer(question, data)
  );
}

function deterministicAnswer(question, data) {
  const q = question.toLowerCase();
  if (/top scorer|most runs|highest scorer/.test(q)) {
    return data.topScorer
      ? `${data.topScorer.name} is the top scorer with ${data.topScorer.runs} run(s) in the recorded data.`
      : "I can't answer that from the recorded match data.";
  }
  if (/score|how many runs|total runs/.test(q)) return `${data.battingTeam}: ${data.totalRuns}/${data.wickets}.`;
  if (/run rate/.test(q)) return `The recorded run rate is ${data.runRate}.`;
  return "I can't answer that from the recorded match data.";
}
