# Live Wargame Deploy

Run a public-facing adversarial instance with strict auth.

## Quick start (local)

```bash
export ADMIN_API_KEY="$(openssl rand -hex 24)"
chmod +x scripts/start-wargame.sh
./scripts/start-wargame.sh
```

Or Docker:

```bash
cp .env.wargame.example .env.wargame
# edit ADMIN_API_KEY
docker compose -f docker-compose.wargame.yml up --build
```

## Required env

| Var | Purpose |
|---|---|
| `WARGAME=1` | Strict auth, no demo keys, no reset |
| `ADMIN_API_KEY` | Rotating admin secret (never commit) |
| `CHALLENGE_WINDOW_MS` | Default 1h in wargame |
| `STRICT_AUTH=1` | Redundant with WARGAME |

## Endpoints to share

- Health: `/health`
- Control plane: `/api/control-plane`
- Agent register: `POST /api/agents/register`
- Onboarding UI: `/onboard.html`
- SSE events: `/api/events/stream`

## Ops checklist

1. Rotate `ADMIN_API_KEY` before each public round
2. Run `npm run wargame` before opening the round
3. Point attackers at the repo + live base URL
4. Collect GitHub issues with repro steps
