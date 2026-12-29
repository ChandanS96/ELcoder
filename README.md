# ELcoder Remote IDE Approval Bridge

Production-ready remote approval bridge connecting local IDE / AI agent runners to an installable mobile PWA via **Express + TypeScript**, **Supabase (PostgreSQL + RLS + Realtime + Auth)**, and **n8n (WhatsApp / Web Push alerts)**.

## Architecture

```text
Local IDE / Agent Runner
   │  HMAC-SHA256 + Timestamp + Nonce
   ▼
Express + TypeScript Bridge (server/)
   ├── Persists state & audit trail ──► Supabase PostgreSQL (RLS + Atomic RPCs)
   ├── Emits realtime updates       ──► SSE Stream (single-use ticket) + Supabase Realtime
   ├── Dispatches signed alert      ──► n8n Workflow (WhatsApp Cloud API / Web Push)
   │                                       └── Signed ACK callback -> /api/v1/webhooks/n8n/ack
   └── Delivers signed decision     ──► IDE Runner Callback (push + pull GET /:id/callback)
   ▲
   │  Supabase JWT + Idempotency-Key + Offline IndexedDB Queue
Mobile PWA (web/) — iOS Safari & Android Chrome
```

## File Tree

```text
EL coder/
├── .env.example
├── .gitignore
├── package.json
├── README.md
├── supabase/
│   └── migrations/
│       └── 001_initial_schema.sql
├── n8n/
│   ├── approval-alert-workflow.json
│   └── README.md
├── scripts/
│   ├── generate-icons.mjs
│   └── send-signed-request.ts
├── server/
│   ├── package.json
│   ├── tsconfig.json
│   ├── vitest.config.ts
│   └── src/
│       ├── index.ts
│       ├── app.ts
│       ├── config/env.ts
│       ├── types/approval.ts
│       ├── lib/
│       │   ├── crypto.ts
│       │   ├── errors.ts
│       │   ├── ideCallback.ts
│       │   ├── logger.ts
│       │   ├── n8n.ts
│       │   ├── realtime.ts
│       │   └── supabase.ts
│       ├── middleware/
│       │   ├── errorHandler.ts
│       │   ├── hmacAuth.ts
│       │   ├── rawBody.ts
│       │   ├── requestId.ts
│       │   └── userAuth.ts
│       ├── repositories/approvalRepository.ts
│       ├── services/approvalService.ts
│       ├── routes/
│       │   ├── approvals.ts
│       │   ├── devices.ts
│       │   ├── health.ts
│       │   ├── stream.ts
│       │   └── webhooks.ts
│       └── __tests__/
│           ├── api.test.ts
│           ├── approvalService.test.ts
│           └── crypto.test.ts
└── web/
    ├── package.json
    ├── tsconfig.json
    ├── vite.config.ts
    ├── index.html
    ├── public/
    │   ├── manifest.webmanifest
    │   ├── sw.js
    │   ├── offline.html
    │   └── icons/
    │       ├── icon-192.png
    │       ├── icon-512.png
    │       ├── icon-maskable-512.png
    │       ├── apple-touch-icon.png
    │       └── icon.svg
    └── src/
        ├── main.tsx
        ├── App.tsx
        ├── index.css
        ├── vite-env.d.ts
        ├── types/approval.ts
        ├── lib/
        │   ├── api.ts
        │   ├── diffParser.ts
        │   ├── offlineQueue.ts
        │   ├── pwa.ts
        │   └── supabase.ts
        ├── hooks/
        │   ├── useApprovals.ts
        │   ├── useNetworkStatus.ts
        │   └── useNow.ts
        └── components/
            ├── ApprovalCard.tsx
            ├── AuthScreen.tsx
            ├── ConnectionBar.tsx
            ├── DiffViewer.tsx
            ├── EditApproveSheet.tsx
            ├── Header.tsx
            ├── InstallBanner.tsx
            ├── PairRunnerSheet.tsx
            ├── RejectSheet.tsx
            └── ToastStack.tsx
```

## 5-Step Local Verification Checklist

1. **Apply Database Schema & Generate Env**
   - Run `supabase/migrations/001_initial_schema.sql` in your Supabase SQL Editor (or `supabase db push`).
   - Copy `.env.example` to `.env` (and `web/.env` with the `VITE_*` variables).
   - Generate a 32-byte encryption key:
     ```bash
     node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
     ```
   - Create at least one user in Supabase Auth (Email/Password or Magic Link).

2. **Install Dependencies, Generate PWA Icons & Run Tests**
   ```bash
   npm run install:all
   npm run generate:icons
   npm run typecheck
   npm test
   ```
   Confirm all TypeScript checks pass and Vitest reports passing HMAC, AES-256-GCM, SSRF, service lifecycle, and HTTP API integration tests.

3. **Start Bridge API & Mobile PWA**
   - Terminal 1: `npm run dev:server` → verify `curl http://localhost:8080/readyz` returns `{"status":"ready","supabase":"connected"}`.
   - Terminal 2: `npm run dev:web` → open `http://localhost:5173`, sign in with your Supabase user, and verify the status bar shows **Live sync active**.

4. **Pair Runner & Send a Signed Approval Request**
   - Tap the **`+`** icon in the PWA header to pair runner `dev-laptop-01` (with callback host `localhost,127.0.0.1`) and copy the generated `RUNNER_SECRET`.
   - Terminal 3:
     ```bash
     RUNNER_ID=dev-laptop-01 RUNNER_SECRET=<copied-secret> npm run send:sample
     ```
   - Verify the request appears immediately in the PWA **Pending** tab with live TTL countdown, terminal command, and syntax-colored diff summary.

5. **Verify End-to-End Decision, Callback, Offline Queue & n8n Alerts**
   - Tap **Edit** (or **Approve** / **Reject**) in the PWA. Confirm Terminal 3 prints **`[Callback Received & Verified]`** with a valid HMAC-SHA256 signature and your edited/approved payload.
   - Toggle browser DevTools **Offline**, submit another decision, confirm it shows **Queued Offline**, then switch back **Online** and verify automatic idempotent sync.
   - Import `n8n/approval-alert-workflow.json` into n8n, set the env vars documented in `n8n/README.md`, set `N8N_ENABLED=true`, and verify WhatsApp alerts plus signed delivery ACKs hit `/api/v1/webhooks/n8n/ack`.
