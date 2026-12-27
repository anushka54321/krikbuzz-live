# Deployment checklist (Render)

1. Push this repository to a new public GitHub repository.
2. Create a PostgreSQL database on Render (or another managed PostgreSQL provider).
3. Create a Render Web Service connected to the GitHub repository.
4. Build command: `npm install`
5. Start command: `npm start`
6. Add environment variables:
   - `DATABASE_URL` = managed PostgreSQL internal/external URL as appropriate
   - `JWT_SECRET` = long random secret
   - `ADMIN_EMAIL` = an email you control
   - `ADMIN_PASSWORD` = a strong unique password
   - `GROQ_API_KEY` = optional key; do not commit it
   - `GROQ_MODEL` = `llama-3.3-70b-versatile`
7. Deploy and verify `https://YOUR-SERVICE.onrender.com/api/health` returns `{"status":"ok"}`.
8. Open the live site in an incognito window; create a fan account and verify the score changes.
9. Keep the service and database active through the evaluation period.

Do not claim 50-client/1-second performance until you have run a load test against the deployed URL. This starter uses a single server instance; do not scale it horizontally until Redis fan-out is added.
