
import { query } from "./db.js";
import { ballCommentary } from "./ai.js";

const batters = [
  "Rohit Sharma",
  "Shubman Gill",
  "Virat Kohli",
  "Suryakumar Yadav"
];

const bowlers = [
  "Mitchell Starc",
  "Pat Cummins",
  "Adam Zampa"
];

const outcomes = [
  { runs: 0, wickets: 0, legal: true },
  { runs: 1, wickets: 0, legal: true },
  { runs: 1, wickets: 0, legal: true },
  { runs: 2, wickets: 0, legal: true },
  { runs: 3, wickets: 0, legal: true },
  { runs: 4, wickets: 0, legal: true },
  { runs: 6, wickets: 0, legal: true },
  { runs: 0, wickets: 1, legal: true },
  { runs: 1, wickets: 0, legal: false, extras: 1 }
];

const MAX_OVERS = 20;

export function startSimulator(broadcast) {
  const interval = Math.max(
    1000,
    Number(process.env.SIMULATOR_INTERVAL_MS || 2500)
  );

  let busy = false;
  let finished = false;

  const timer = setInterval(async () => {
    if (busy || finished) return;
    busy = true;

    try {
      const latest = await query(
        `SELECT COALESCE(MAX(seq),0)::int AS seq,
                COALESCE(MAX(innings),0)::int AS innings
         FROM balls WHERE match_id='demo'`
      );

      let innings = latest.rows[0].innings || 1;

      if (innings > 2) {
        finished = true;
        return;
      }

      let state = await query(
        `SELECT
           COUNT(*) FILTER (WHERE legal=true)::int AS legal_balls,
           COALESCE(SUM(wickets),0)::int AS wickets,
           COALESCE(SUM(runs+extras),0)::int AS runs
         FROM balls
         WHERE match_id='demo' AND innings=$1`,
        [innings]
      );

      let current = state.rows[0];

      const first = await query(
        `SELECT COALESCE(SUM(runs+extras),0)::int AS runs
         FROM balls WHERE match_id='demo' AND innings=1`
      );

      const target = first.rows[0].runs + 1;

      const inningsEnded =
        current.wickets >= 10 ||
        current.legal_balls >= MAX_OVERS * 6 ||
        (innings === 2 && current.runs >= target);

      if (inningsEnded) {
        if (innings === 2) {
          finished = true;
          console.log("Krikbuzz match completed!");
          return;
        }

        innings = 2;

        state = await query(
          `SELECT
             COUNT(*) FILTER (WHERE legal=true)::int AS legal_balls,
             COALESCE(SUM(wickets),0)::int AS wickets,
             COALESCE(SUM(runs+extras),0)::int AS runs
           FROM balls
           WHERE match_id='demo' AND innings=2`
        );

        current = state.rows[0];
      }

      const legalBalls = current.legal_balls;
      const overNumber = Math.floor(legalBalls / 6);
      const ballNumber = (legalBalls % 6) + 1;

      const outcome =
        outcomes[Math.floor(Math.random() * outcomes.length)];

      const ball = {
        match_id: "demo",
        seq: latest.rows[0].seq + 1,
        innings,
        over_number: overNumber,
        ball_number: ballNumber,
        batter: batters[Math.min(3, Math.floor(legalBalls / 18))],
        bowler: bowlers[overNumber % bowlers.length],
        runs: outcome.runs,
        extras: outcome.extras || 0,
        wickets: outcome.wickets,
        legal: outcome.legal
      };

      const saved = await query(
        `INSERT INTO balls
         (match_id,seq,innings,over_number,ball_number,
          batter,bowler,runs,extras,wickets,legal)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         RETURNING *`,
        [
          ball.match_id, ball.seq, ball.innings,
          ball.over_number, ball.ball_number,
          ball.batter, ball.bowler, ball.runs,
          ball.extras, ball.wickets, ball.legal
        ]
      );

      const record = saved.rows[0];

      broadcast({ type: "ball", ...record });

      ballCommentary(record)
        .then(async (line) => {
          await query(
            "UPDATE balls SET commentary=$1 WHERE id=$2",
            [line, record.id]
          );

          broadcast({
            type: "commentary",
            seq: record.seq,
            commentary: line
          });
        })
        .catch((err) =>
          console.error("Commentary error:", err.message)
        );

      const runsAfter = current.runs + ball.runs + ball.extras;
      const wicketsAfter = current.wickets + ball.wickets;
      const legalAfter = legalBalls + (ball.legal ? 1 : 0);

      const overEnded =
        (ball.legal && ballNumber === 6) ||
        wicketsAfter >= 10 ||
        legalAfter >= MAX_OVERS * 6 ||
        (innings === 2 && runsAfter >= target);

      if (overEnded) {
        await scoreCompletedOver(innings, overNumber);
      }

    } catch (error) {
      console.error("Simulator error:", error.message);
    } finally {
      busy = false;
    }
  }, interval);

  return () => clearInterval(timer);
}

async function scoreCompletedOver(innings, overNumber) {
  const sum = await query(
    `SELECT COALESCE(SUM(runs+extras),0)::int AS total
     FROM balls
     WHERE match_id='demo'
       AND innings=$1
       AND over_number=$2`,
    [innings, overNumber]
  );

  const total = sum.rows[0].total;

  const actualBucket =
    total <= 5 ? "0-5" :
    total <= 10 ? "6-10" : "11+";

  const predictions = await query(
    `SELECT id,bucket FROM predictions
     WHERE match_id='demo'
       AND innings=$1
       AND over_number=$2
       AND scored=false`,
    [innings, overNumber]
  );

  const buckets = ["0-5", "6-10", "11+"];

  for (const prediction of predictions.rows) {
    const distance = Math.abs(
      buckets.indexOf(prediction.bucket) -
      buckets.indexOf(actualBucket)
    );

    const points =
      distance === 0 ? 10 :
      distance === 1 ? 3 : 0;

    await query(
      `UPDATE predictions
       SET points=$1,scored=true
       WHERE id=$2`,
      [points, prediction.id]
    );
  }
}
