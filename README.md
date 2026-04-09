# SNS FinanceAI

SNS FinanceAI is a self-hosted web-based financial management system with:

- account creation and login
- structured earnings, expenses, loans, and transaction records
- an SNS CFO engine for financial summaries, debt guidance, and purchase analysis
- background browser push notifications through a service worker
- per-user notification settings for in-app, push, email, SMS, and quiet hours
- local email/SMS outbox fallback in `data/outbox/` when live provider credentials are not configured
- local persistent storage in `data/financeai-db.json`
- no external AI APIs

## Main files

- `server.js` - Express server and API routes
- `src/auth.js` - password hashing and cookie session handling
- `src/db.js` - local JSON persistence layer
- `src/finance-engine.js` - SNS CFO logic, forecasting, debt analysis, and purchase planning
- `src/notification-engine.js` - notification settings, push/email/SMS delivery, and reminder sweeps
- `public/index.html` - main application shell
- `public/styles.css` - dashboard UI styling
- `public/app.js` - frontend dashboard logic
- `public/sw.js` - browser service worker for background push notifications
- `master-run.sh` - one-command install, cleanup, validation, and startup script

## Run the whole system

```bash
./master-run.sh
```

What it does:

- installs dependencies
- stops the previous app process on the FinanceAI port
- runs code checks
- starts the full web system

Default URL:

```text
http://127.0.0.1:4173
```

## Notification providers

Browser push works on `localhost` after the user enables alerts in the dashboard.

Optional live provider environment variables:

- `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` for web push
- `SMTP_URL` or `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` for email
- `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER` for SMS

If email or SMS credentials are missing, SNS FinanceAI writes those messages to:

- `data/outbox/email-outbox.jsonl`
- `data/outbox/sms-outbox.jsonl`
  
# Developer & Note
- Satya Narayan Sahu
- This entire system fully owned by Satya Narayan Sahu and don't allow for any open source uses to other developers
