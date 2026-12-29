# n8n Alert Workflow Setup

Import [`approval-alert-workflow.json`](./approval-alert-workflow.json) into your n8n instance (`Workflows -> Import from File`).

## Required n8n Environment Variables

Configure these environment variables in your n8n host/container:

- `N8N_WEBHOOK_SECRET` — must exactly match `N8N_WEBHOOK_SECRET` on the Express bridge server.
- `WEBHOOK_MAX_SKEW_SECONDS` — default `300`.
- `PWA_BASE_URL` — HTTPS URL of the deployed mobile PWA (used to generate deep links like `https://approve.elcoder.dev/?request=<uuid>`).
- `BRIDGE_BASE_URL` — HTTPS URL of the Express bridge API (used for signed ACK callbacks to `/api/v1/webhooks/n8n/ack`).
- `WHATSAPP_PHONE_NUMBER_ID` — Meta WhatsApp Business Cloud API phone number ID.
- `WHATSAPP_ACCESS_TOKEN` — Meta WhatsApp Cloud API permanent/system user token.
- `DEFAULT_WHATSAPP_TO` — Default E.164 recipient number (e.g., `919876543210`, without `+`).

## Canonical HMAC-SHA256 Signing Format

Both bridge -> n8n and n8n -> bridge sign the exact canonical string:

```text
METHOD\nPATH\nTIMESTAMP\nNONCE\nSHA256_HEX(RAW_BODY)
```

Headers:
- `x-elcoder-runner-id`
- `x-elcoder-timestamp` (Unix epoch seconds)
- `x-elcoder-nonce` (unique random hex string per request)
- `x-elcoder-signature` (`sha256=<64-char lowercase hex>`)

## Optional Web Push Node

The bridge also forwards `pushSubscriptions` (from Supabase `push_subscriptions`) in the webhook payload so you can attach a Web Push / FCM / OneSignal HTTP Request node in parallel with **Send WhatsApp Alert** and post a second signed ACK with `channel: "web_push"`.
