# Deploy ShifaCare on Render

The included Blueprint provisions one paid Node web service and a 1 GB persistent disk. Review the price before creating resources. The repository root must contain package.json and render.yaml.

## 1. Check locally

Use Node.js 24. From the project root run the following.

```bash
npm ci
npm test
git status --short
```

The tests use isolated databases. Ensure .env, cookies, databases and node_modules are absent from staged files. Push the project to your own private Git repository.

## 2. Create a Blueprint

1. In the [Render dashboard](https://dashboard.render.com/), choose **New → Blueprint**, connect the repository and select the branch containing render.yaml.
2. Verify the **Starter** web service, one instance, Node runtime, and disk mounted at `/var/data`. The database path is `/var/data/clinic.sqlite`. SQLite journals share the disk.
3. Set **DEMO_PASSWORD** to the challenge password supplied separately before the first boot. Render generates **SESSION_SECRET**. Keep it stable across restarts. For an existing Blueprint set missing variables in the service environment.
4. To enable AI, add **OPENROUTER_API_KEY** in the service environment. Leave it absent for fallback. Never add keys to Git or the browser.
5. Review charges and deploy. Build runs `npm ci --omit=dev`. Start runs `npm start`. The server binds Render's assigned PORT and uses HTTPS session cookies behind the proxy.

## 3. Verify the service

Open the assigned HTTPS URL and visit `/healthz` for a database check. Sign in as Hira. Book a free slot, confirm and record the time. Restart the service, sign in again and verify the booking and history survived. Reset as reception before judging.

Keep the disk attached. Run a single instance so the database and event stream stay consistent. Plan for downtime during redeployments. Never run the demo reset against real patient records.

## Operations

- First boot seeds users and bookings once. Changing DEMO_PASSWORD later does not rewrite existing hashes. Reset restores appointments and clears chats, proposals and audit history. It preserves users.
- If the database resets after deployment, check the mounted path and DB_FILE before writing more data. Keep a consistent SQLite backup using its backup API before changing storage.
- If cookies fail, use the HTTPS service URL. For HTTP localhost leave NODE_ENV unset. If OpenRouter fails, look for the fallback label.
- The seed and demo credentials are for fictitious data. Remove the service and disk when judging is complete if no longer required.

[Render persistent disks](https://render.com/docs/disks) · [Blueprint reference](https://render.com/docs/blueprint-spec)
