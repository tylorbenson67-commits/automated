# Deploy Relay to a VPS with Docker

This deployment runs the app as a non-root Node.js container behind Caddy. Caddy provides automatic HTTPS and basic authentication for the dashboard and non-webhook routes. Twilio webhook routes remain public so Twilio can reach them; the app verifies their Twilio signatures.

## Prerequisites

- A VPS with Docker Engine and Docker Compose v2 installed.
- A domain name whose DNS A/AAAA records point to the VPS.
- Firewall rules allowing TCP ports `80` and `443` from the internet. Keep SSH access restricted to trusted IPs where possible.
- A Twilio account, Account SID, auth token, and verified Twilio phone number.
- A public HTTPS URL for `PUBLIC_BASE_URL`, normally `https://your-domain.example`.

The app uses a JSON file in a named Docker volume. This is suitable for a small single-instance deployment, not a multi-replica or high-volume production system.

## 1. Copy the project to the VPS

Copy the project to a directory such as `/opt/relay` using your preferred secure method. Do not copy `.env` or `.env.deploy` into source control.

## 2. Configure live Twilio access

On a machine with Node.js 20.19+, configure the app environment:

```sh
cp .env.example .env
npm run setup:twilio
npm run config:check
```

The setup command hides the auth token while typing. Ensure these values are present in `.env`:

```dotenv
CALL_PROVIDER=twilio
TWILIO_ACCOUNT_SID=AC...
TWILIO_AUTH_TOKEN=...
TWILIO_PHONE_NUMBER=+15551234567
PUBLIC_BASE_URL=https://calls.your-domain.example
```

`PUBLIC_BASE_URL` must exactly match the public HTTPS origin used by Caddy. Transfer `.env` to the VPS securely if you ran setup on another machine.

## 3. Configure the proxy

Copy the deployment environment template:

```sh
cp .env.deploy.example .env.deploy
```

Set `DOMAIN` to the hostname only, set `BASIC_AUTH_USER`, and replace `BASIC_AUTH_PASSWORD_HASH` with a bcrypt hash. Generate the hash with Docker:

```sh
docker run --rm caddy:2-alpine caddy hash-password
```

Enter a strong password at the prompt and paste the resulting hash into `.env.deploy`. Do not put the plaintext password in the file. Save the password in your password manager for the dashboard login.

## 4. Build and start

From the project directory on the VPS:

```sh
docker compose --env-file .env.deploy up --build -d
docker compose --env-file .env.deploy ps
docker compose --env-file .env.deploy logs -f
```

The app listens privately on container port `3000`; only Caddy publishes ports `80` and `443`. Call records persist in the `relay-data` named volume.

## 5. Verify and connect Twilio

Test the authenticated health endpoint:

```sh
curl -u 'your-basic-auth-user:your-password' https://calls.your-domain.example/api/health
```

Open `https://calls.your-domain.example` in a browser and complete the basic-auth prompt.

In the Twilio Console, set the phone number's **Voice & Fax → A CALL COMES IN** webhook to:

```text
https://calls.your-domain.example/api/webhooks/twilio/voice
```

Use **HTTP POST**. The app sends status callbacks automatically to `/api/webhooks/twilio/status` when `PUBLIC_BASE_URL` is configured.

Place a test call only after the dashboard and webhook are reachable. Use a number you own and have consent to contact.

## Updates and backups

After changing the app, rebuild and restart:

```sh
docker compose --env-file .env.deploy up --build -d
```

Back up the `relay-data` volume regularly. For a production deployment with multiple users or replicas, replace the JSON store with a shared transactional database and add user authentication, authorization, audit logging, monitoring, and a durable job queue.

## Security notes

- Keep `.env` and `.env.deploy` private and ignored by Git.
- Do not disable Twilio signature verification or expose the app container port directly.
- Basic auth is a single shared credential, not a multi-user account system.
- Follow applicable consent, do-not-call, privacy, and telemarketing laws before making live calls.
