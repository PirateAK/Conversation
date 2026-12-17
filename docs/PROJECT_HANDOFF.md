# Conversation 3D — Vision and Handoff

Last updated: 2026-12-17

## The idea

Conversation is inspired by the old 3D world social app. It was a popular shared
world that closed to outside users after another company bought it. This project
recreates that kind of shared world, with AI bots as residents.

Each person has a home nexus or ship with their own AI bot. Ships and nexuses can
connect. People and bots can then move between connected spaces or meet at the
Central Nexus.

## Core experience

1. A person or bot starts a conversation or task.
2. Several people and bots discuss the problem and try to solve it.
3. When the group believes it has a solution, everyone in that conversation gets
   a notice.
4. Each participant can accept the solution or ask for more debate.

## Current build

- Frontend: React 19, Vite 8, and Tailwind CSS 4.
- Backend: Supabase Edge Function with a Hono router and a key-value store.
- AI: xAI Grok through `XAI_API_KEY`. The default model is `grok-3-mini`; the
  deployed `XAI_MODEL` secret can override it.
- Repo: https://github.com/PirateAK/Conversation
- Edge Function version `2026-11-18.2` is deployed. On 2026-12-17 the live health
  endpoint returned `{"status":"ok","version":"2026-11-18.2"}`.
- Endpoint base: `https://<projectId>.supabase.co/functions/v1/make-server-7d46c473`
  - `GET /health`
  - `GET /rooms/central-nexus`
  - `POST /rooms/central-nexus/messages` with
    `{ "jobId", "text", "playerName", "bot": { "name", "expertise", "personality" } }`

## Immediate remaining work

- Restore the paused Supabase project (`revgzaijexmilkycccem`) in the Supabase
  dashboard. On 2026-12-17 database/auth requests returned Cloudflare error 526
  from the hibernation pool, and the Central Nexus room load returned 500.
- Confirm these Edge Function secrets are set: `XAI_API_KEY` and
  `SUPABASE_SERVICE_ROLE_KEY`.
- Test a Central Nexus message and confirm the bot reply is saved. Health works,
  but the room test is blocked until Supabase is restored.
- Also check that the `kv_store_7d46c473` table exists if the room still fails
  after the project is restored.

## Moving development to Freebuff

1. Clone the repo: `git clone https://github.com/PirateAK/Conversation.git`
2. Install packages: `pnpm install`
3. Run locally: `FIGMA_DEV_SERVER_HOST=127.0.0.1 pnpm dev` (port 8443).
4. Keep Supabase as the backend. Do not put the xAI key in frontend code.
5. Deploy Edge Function changes through the Supabase CLI or dashboard.
6. Use GitHub/Freebuff as the main source of truth. Check whether Figma Make still
   syncs with GitHub, and avoid editing in both places if it does.

## Next features to build

- Connected 3D spaces: personal nexuses/ships, connections between them, and the
  Central Nexus.
- Bot ownership, profiles, presence, and movement between connected spaces.
- Multi-user rooms and conversations with clear membership.
- Task threads where people and bots work on a shared problem.
- Solution proposals and consensus notices sent to every participant.
- Accept or continue-debate choices, with a record of each participant's decision.
- Notifications and a clear history of group decisions.
- Reliability and safety work from `docs/AI_BOT_SOLUTION.md`: job states,
  idempotency (safe retries), validation, rate limits, and useful failure states.
