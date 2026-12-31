# Relay — business calling

Relay is a small, self-contained outbound calling service for businesses. It includes a responsive dashboard, a JSON call log, an HTTP API, and Twilio text-to-speech calls.

## What it does

- Place an outbound call with a recipient, sender, business name, and spoken script.
- Track queued, ringing, active, completed, failed, busy, and missed calls.
- View totals, completion rate, recent activity, and call duration in the dashboard.
- Persist call records locally in `data/calls.json` with atomic, serialized writes.
- Receive Twilio status callbacks and serve a TwiML voice webhook.
- Run in **demo mode** without credentials; demo calls are simulated and clearly labeled.

## Requirements

- Node.js 20.19 or newer (Node.js 22+ is also supported).
- No npm dependencies are required for the app itself.
- A Twilio account and phone number are required only for live calls.

## Run the demo

From this directory:

```sh
npm start
```

Open <http://localhost:3000>. The default mode is `demo`; enter a recipient, business name, and script to create a simulated call. The demo sender defaults to `+15550000000`.

For automatic restart while editing, use:

```sh
npm run dev
```

## Connect live Twilio calls

1. Create a Twilio account and buy or verify a phone number.
2. Run `npm run setup:twilio` and enter your Account SID, auth token, phone number, and public base URL. The auth token is hidden while typing. The command preserves unrelated settings, validates the values, and writes `.env` with restricted permissions. You can optionally pass a different env-file path as the first argument. For non-interactive setup, set `TWILIO_SETUP_NONINTERACTIVE=1` and provide the four Twilio environment variables.
3. Run `npm run config:check` to validate the saved configuration without printing secrets. Live setup requires a valid `AC` account SID, an E.164 phone number, and a publicly reachable HTTPS `PUBLIC_BASE_URL`. A tunnel such as ngrok can be used for development.

   Manual alternative: copy `.env.example` to `.env` (on Windows, `copy .env.example .env`) and set:

   ```dotenv
   CALL_PROVIDER=twilio
   TWILIO_ACCOUNT_SID=ACyour_account_sid
   TWILIO_AUTH_TOKEN=your_auth_token
   TWILIO_PHONE_NUMBER=+15551234567
   PUBLIC_BASE_URL=https://calls.your-domain.example
   ```

   Do not commit `.env` or share your auth token.
4. In the Twilio Console, set the phone number's **Voice & Fax → A CALL COMES IN** webhook to:

   ```text
   https://calls.your-domain.example/api/webhooks/twilio/voice
   ```

   Use **HTTP POST** as the webhook method. The app automatically sends status callbacks to `/api/webhooks/twilio/status` when `PUBLIC_BASE_URL` is configured.
5. Restart with `npm start` and place a call from the dashboard.

The outbound call uses Twilio TwiML directly, so the spoken script does not depend on a separate hosting service. Live webhook requests are signature-verified with your Twilio auth token.

## API

All dashboard API responses are JSON. Phone numbers must use E.164 format, such as `+15551234567`.

### Create a call

```sh
curl -X POST http://localhost:3000/api/calls \
  -H 'Content-Type: application/json' \
  -d '{"to":"+15551234567","businessName":"Acme Dental","message":"This is a reminder about your appointment tomorrow."}'
```

`from` is optional when `TWILIO_PHONE_NUMBER` is configured. In demo mode it defaults to `+15550000000`.

### Other endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/health` | Service and mode health check |
| `GET` | `/api/config` | Non-secret dashboard configuration |
| `GET` | `/api/calls?limit=20` | Recent calls and aggregate statistics |
| `GET` | `/api/calls/:id` | One call by internal ID or Twilio SID |
| `POST` | `/api/webhooks/twilio/status` | Twilio status callback |
| `POST` | `/api/webhooks/twilio/voice` | TwiML voice response |

## Configuration

| Variable | Default | Description |
| --- | --- | --- |
| `CALL_PROVIDER` | `demo` | `demo` or `twilio` |
| `PORT` | `3000` | HTTP port |
| `HOST` | `127.0.0.1` | Bind address |
| `DATA_FILE_PATH` | `data/calls.json` | JSON call store location |
| `MAX_CALLS_PER_MINUTE` | `10` | Per-process call creation rate limit |
| `PUBLIC_BASE_URL` | empty | Public HTTPS origin for Twilio webhooks; required for live setup |
| `CALL_GREETING` | business greeting | Message for inbound voice webhook calls without a stored script |

## Tests

```sh
npm test
```

The tests cover validation, XML escaping, demo call creation, persistence, dashboard routes, Twilio status updates, and secure setup-file handling. The setup command was also smoke-tested with dummy credentials; no real call is placed by the tests.

## Docker / VPS deployment

For a live single-instance deployment, see [DEPLOYMENT.md](DEPLOYMENT.md). It includes a non-root Dockerfile, persistent volumes, Caddy HTTPS, basic authentication, DNS/firewall requirements, and deployment commands. The VPS address and your Twilio credentials are required before a real deployment can be completed.

## Production considerations

This is a local, single-instance MVP, not a multi-tenant production deployment. Before handling real customer calls:

- Add authentication, authorization, audit logs, monitoring, and a shared transactional database.
- Put the app behind HTTPS and a reverse proxy; protect webhook endpoints with signature verification.
- Obtain appropriate consent, honor do-not-call lists, and follow applicable telemarketing and privacy laws (for example TCPA in the United States).
- Add durable queues, retries with idempotency, provider rate-limit handling, and failure alerts.
- Review data retention and access controls for call recordings, scripts, and phone numbers.

The JSON store is intentionally simple and is not safe for multiple app replicas or high-volume production use.
