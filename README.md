# LendLoop

> *Borrow what you need. Lend what you don't.*

LendLoop is a neighborhood tool-lending board built with **Next.js (App Router)**, **Clerk**, **Convex**, and **n8n** (self-hosted via Docker), designed with backend-enforced role-based access control (RBAC), data minimization, HMAC-signed bidirectional webhooks, and idempotent automation write-backs.

---

## Architecture

```mermaid
flowchart LR
    U["Neighbor / Admin Browser"] -->|"Clerk Session + Public Read"| NX["Next.js App Router"]
    NX -->|"Public Query (name + category only)"| CX["Convex Backend"]
    NX -->|"Authenticated Queries / Mutations (Clerk JWT)"| CX
    CX -->|"Scheduled Action + HMAC-SHA256"| N1["n8n #1: Request Notification"]
    N1 -->|"Minimal Payload + Retry + Error Trigger"| SLK["Notification Channel"]
    N1 -->|"Signed Idempotent Write-back"| CX
    N2["n8n #2: Daily 09:00 Schedule"] -->|"Signed GET /webhooks/n8n/overdue-loans"| CX
    N2 -->|"Per-Loan Reminder + Retry"| SLK
    N2 -->|"Signed Idempotent POST /webhooks/n8n/reminder-status"| CX
    N1 & N2 -.->|"On Failure"| N3["n8n #3: Error Handler"]
    N3 -->|"Redacted Alert + Signed failure telemetry"| CX
```

---

## Local Setup (App, Convex & n8n)

### 1. Prerequisites
- **Node.js** `>= 20.9`
- **Docker** + **Docker Compose** (for self-hosted n8n)
- Free **Clerk** application + **Convex** dev project (`npx convex dev`)

### 2. Install & Configure Environment Variables
```bash
git clone https://github.com/chaos666888/lendloop.git
cd lendloop
npm install
cp .env.example .env.local
cp .env.example .env
```

Generate three 32-byte random secrets for `.env` and Convex (`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`):
- `N8N_ENCRYPTION_KEY`
- `N8N_OUTBOUND_WEBHOOK_SECRET`
- `N8N_INBOUND_API_SECRET`

| Variable | Where set | Purpose |
|---|---|---|
| `NEXT_PUBLIC_CONVEX_URL` | `.env.local` | Convex client URL |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | `.env.local` | Clerk frontend publishable key |
| `CLERK_SECRET_KEY` | `.env.local` | Clerk middleware/server secret |
| `CLERK_JWT_ISSUER_DOMAIN` | Convex Env (`npx convex env set`) | Clerk JWT issuer validating tokens in Convex |
| `ADMIN_CLERK_USER_IDS` | Convex Env | Comma-separated Clerk `sub` IDs assigned the `admin` role |
| `N8N_REQUEST_WEBHOOK_URL` | Convex Env | n8n webhook URL for Workflow #1 |
| `N8N_OUTBOUND_WEBHOOK_SECRET` | Convex Env & Docker `.env` | Shared HMAC-SHA256 secret signing Convex → n8n webhooks |
| `N8N_INBOUND_API_SECRET` | Convex Env & Docker `.env` | Shared HMAC-SHA256 secret verifying n8n → Convex HTTP calls |
| `CONVEX_SITE_URL` | Docker `.env` | Convex HTTP router origin (`http://host.docker.internal:3211` local or `.convex.site` cloud) |
| `NOTIFICATION_WEBHOOK_URL` | Docker `.env` | Optional Slack/Discord/webhook endpoint (logs mock output when unset) |
| `ALERT_WEBHOOK_URL` | Docker `.env` | Optional ops alert endpoint for `03_error_handler.json` |

### 3. Run Convex & Next.js Locally
In terminal 1:
```bash
npx convex dev
```
Configure Convex backend environment variables (first time):
```bash
npx convex env set CLERK_JWT_ISSUER_DOMAIN "https://your-instance.clerk.accounts.dev"
npx convex env set ADMIN_CLERK_USER_IDS "user_your_admin_clerk_id"
npx convex env set N8N_REQUEST_WEBHOOK_URL "http://localhost:5678/webhook/lendloop/request-notification"
npx convex env set N8N_OUTBOUND_WEBHOOK_SECRET "<same-secret-as-.env>"
npx convex env set N8N_INBOUND_API_SECRET "<same-secret-as-.env>"
```
In terminal 2:
```bash
npm run dev
```

### 4. Start Self-Hosted n8n & Import Workflows
```bash
docker compose up -d
```
1. Open `http://localhost:5678` and finish owner account setup.
2. Import the three exported workflows from `n8n/workflows/`:
   - `n8n/workflows/03_error_handler.json` (import first so error workflow ID `lendloop-error-handler` resolves, or link in Workflow Settings)
   - `n8n/workflows/01_request_notification.json`
   - `n8n/workflows/02_overdue_reminders.json`
3. Toggle **Active** on the workflows. All secret references use `$env.*` — zero credentials live in the exported JSONs.

### 5. Run Verification Checks
```bash
npm run typecheck
npm test
npm run build
```

---

## Security & Data-Minimization Decisions

1. **Strict Backend RBAC (`convex/tools.ts`, `convex/loans.ts`, `convex/users.ts`)**:
   - Roles are **never accepted from client arguments**. `users.syncCurrentUser` assigns `"admin"` exclusively from `process.env.ADMIN_CLERK_USER_IDS` against the verified Clerk JWT `subject`.
   - Regular users (`user`) can only edit/delete their own listings (`tool.ownerId === currentUser._id`), borrow tools they do not own, and approve/decline/return only loans on their own tools (`loan.lenderId === currentUser._id`).
   - Only `admin` can delete any listing, query `loans.listAllForAdmin`, or call `users.setTrustedLender` — every privileged action writes an entry to `auditLogs`.
2. **Unauthenticated Data Minimization (`tools.listPublicAvailable`)**:
   - The public board explicitly projects `{ _id, name, category }`. Neighbor display names, tool descriptions, `ownerId`, and loan dates are never queried or serialized to unauthenticated clients.
3. **Minimal Automation Payloads**:
   - Outbound Convex → n8n events and `GET /webhooks/n8n/overdue-loans` include only first/display names, tool title, loan status, and due dates — no Clerk IDs, emails, addresses, or notes.
4. **Bidirectional HMAC-SHA256 Authentication & Replay Protection (`convex/lib/hmac.ts`)**:
   - Requests are signed over `${timestamp}.${rawBody}` (or `${timestamp}.GET:${pathname}${search}` for `GET`) using SHA-256 HMAC (`x-lendloop-signature: v1=<hex>`, `x-lendloop-timestamp`).
   - Verification checks a ±300-second replay window and uses constant-time comparison (`timingSafeEqual`).
5. **Idempotent Write-Backs & Visible Failure Telemetry**:
   - All write-backs (`automationEvents` indexed `by_idempotency_key`) deduplicate retries cleanly (`duplicate_ignored`) so n8n retries never double-notify or overwrite timestamps.
   - HTTP nodes use `retryOnFail` (`maxTries: 3`) and connect to `03_error_handler.json`, which redacts bearer tokens/signatures and persists failures back to Convex and the ops alert webhook.

---

## What I Would Change for Production

- **KMS / Secrets Manager Rotation**: Move shared webhook secrets from static `.env` values into AWS Secrets Manager / SSM Parameter Store with dual-key overlapping rotation (`v1`, `v2` signature verification).
- **Observability & Audit Export**: Stream `auditLogs` and structured `automationEvents` to Datadog / CloudTrail with correlation IDs and alert thresholds on consecutive `failed` runs.
- **Persistent Dead-Letter Queue (DLQ)**: Back outbound Convex webhook dispatches with a persistent retry queue (`status = "pending" | "failed"`) and replay button in the Admin panel.
- **Per-Endpoint Rate Limiting & Schema Validation**: Add distributed rate limiting (e.g., Upstash / WAF) on n8n public webhook endpoints and strict runtime schema validation (Zod) at every HTTP boundary.
- **Clerk Custom Claims & Organization Isolation**: Sync `role` via Clerk JWT session claims/Organizations for multi-neighborhood tenancy so authorization doesn't depend on an env allowlist.
- **PII & Healthcare-Grade Controls**: In a regulated clinical context (like Fluence), isolate PHI in encrypted storage with KMS envelope encryption, BAA-covered notification providers (never raw Slack/Discord payloads with patient names), automated retention/deletion policies, and immutable audit trails.
