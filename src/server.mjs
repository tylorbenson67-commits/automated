import http from 'node:http';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { CallStore } from './store.mjs';
import { createTwilioCall, TwilioError, verifyTwilioSignature } from './twilio.mjs';
import {
  HttpError,
  buildVoiceTwiML,
  isValidStatus,
  validateCallInput,
} from './validation.mjs';

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC_DIR = path.join(PROJECT_ROOT, 'public');
const MAX_BODY_BYTES = 32 * 1024;
const ACTIVE_STATUSES = new Set(['queued', 'initiated', 'ringing', 'answered', 'in-progress']);
const FAILED_STATUSES = new Set(['failed', 'busy', 'canceled', 'no-answer']);
const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

class RateLimiter {
  constructor(limit) {
    this.limit = limit;
    this.attempts = [];
  }

  consume() {
    const now = Date.now();
    this.attempts = this.attempts.filter((timestamp) => now - timestamp < 60_000);
    if (this.attempts.length >= this.limit) {
      throw new HttpError(429, 'Call rate limit reached. Please try again in a minute.');
    }
    this.attempts.push(now);
  }
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function sendXml(res, xml) {
  res.writeHead(200, {
    'Content-Type': 'text/xml; charset=utf-8',
    'Content-Length': Buffer.byteLength(xml),
    'Cache-Control': 'no-store',
  });
  res.end(xml);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let settled = false;

    req.on('data', (chunk) => {
      if (settled) return;
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        settled = true;
        reject(new HttpError(413, 'Request body is too large.'));
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    });
  });
}

async function readJson(req) {
  const rawBody = await readBody(req);
  try {
    return JSON.parse(rawBody);
  } catch {
    throw new HttpError(400, 'Request body must be valid JSON.');
  }
}

function webhookUrl(req, config, pathname) {
  if (config.publicBaseUrl) return `${config.publicBaseUrl}${pathname}`;
  const protocol = req.headers['x-forwarded-proto'] || 'http';
  return `${protocol}://${req.headers.host || 'localhost'}${pathname}`;
}

function assertValidWebhook(req, config, rawBody, pathname) {
  // Demo webhooks are deliberately open for local testing. Live webhooks always
  // require Twilio's signature so callers cannot forge status updates.
  if (config.provider === 'demo') return;
  const valid = verifyTwilioSignature({
    url: webhookUrl(req, config, pathname),
    rawBody,
    signature: req.headers['x-twilio-signature'],
    authToken: config.twilio.authToken,
  });
  if (!valid) throw new HttpError(403, 'Invalid Twilio webhook signature.');
}

function callStats(calls) {
  const completed = calls.filter((call) => call.status === 'completed').length;
  return {
    total: calls.length,
    completed,
    active: calls.filter((call) => ACTIVE_STATUSES.has(call.status)).length,
    failed: calls.filter((call) => FAILED_STATUSES.has(call.status)).length,
    completionRate: calls.length ? Math.round((completed / calls.length) * 100) : 0,
  };
}

async function listCalls(req, res, url, config, store) {
  if (req.method !== 'GET') throw new HttpError(405, 'Method not allowed.');
  const requestedLimit = Number(url.searchParams.get('limit') || 20);
  if (!Number.isInteger(requestedLimit) || requestedLimit < 1) {
    throw new HttpError(400, 'limit must be a positive integer.');
  }
  const limit = Math.min(requestedLimit, 100);
  const calls = await store.list();
  sendJson(res, 200, {
    calls: calls.slice(0, limit),
    stats: callStats(calls),
    mode: config.provider,
  });
}

async function getCall(req, res, id, store) {
  if (req.method !== 'GET') throw new HttpError(405, 'Method not allowed.');
  const call = await store.get(id);
  if (!call) throw new HttpError(404, 'Call not found.');
  sendJson(res, 200, { call });
}

async function createCall(req, res, config, store, limiter) {
  if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed.');
  limiter.consume();
  const input = await readJson(req);
  const demoSender = config.provider === 'demo' ? '+15550000000' : '';
  const details = validateCallInput(
    input,
    config.twilio.phoneNumber || demoSender,
  );
  const now = new Date().toISOString();
  const call = {
    id: randomUUID(),
    twilioSid: null,
    ...details,
    direction: 'outbound',
    status: 'queued',
    provider: config.provider,
    duration: 0,
    error: null,
    demo: config.provider === 'demo',
    createdAt: now,
    updatedAt: now,
  };

  if (config.provider === 'demo') {
    call.status = 'completed';
    call.duration = 12;
    await store.create(call);
    sendJson(res, 201, { call });
    return;
  }

  await store.create(call);
  try {
    const result = await createTwilioCall(config, call);
    const updated = await store.update(call.id, {
      twilioSid: result.sid,
      status: isValidStatus(result.status) ? result.status : 'queued',
      error: null,
    });
    sendJson(res, 201, { call: updated });
  } catch (error) {
    const message = error instanceof TwilioError
      ? error.message
      : 'The call could not be submitted to Twilio.';
    const updated = await store.update(call.id, { status: 'failed', error: message });
    sendJson(res, 502, { error: message, call: updated });
  }
}

async function statusWebhook(req, res, config, store, pathname) {
  if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed.');
  const rawBody = await readBody(req);
  assertValidWebhook(req, config, rawBody, pathname);
  const params = new URLSearchParams(rawBody);
  const callSid = params.get('CallSid');
  const status = params.get('CallStatus');
  if (!callSid || !status || !isValidStatus(status)) {
    throw new HttpError(400, 'CallSid and a valid CallStatus are required.');
  }

  const existing = await store.get(callSid);
  if (!existing) throw new HttpError(404, 'Call not found for this SID.');
  const rawDuration = params.get('CallDuration') || params.get('DialCallDuration') || '0';
  const duration = Number(rawDuration);
  const errorMessage = params.get('ErrorMessage') || null;
  const updated = await store.update(callSid, {
    status,
    duration: Number.isFinite(duration) && duration >= 0 ? duration : 0,
    error: errorMessage,
  });
  sendJson(res, 200, { ok: true, call: updated });
}

async function voiceWebhook(req, res, config, store, pathname) {
  if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed.');
  const rawBody = await readBody(req);
  assertValidWebhook(req, config, rawBody, pathname);
  const params = new URLSearchParams(rawBody);
  const callSid = params.get('CallSid');
  const existing = callSid ? await store.get(callSid) : null;
  const message = existing?.message || config.voiceGreeting;
  sendXml(res, buildVoiceTwiML({ message }));
}

async function handleApi(req, res, url, context) {
  const { config, store, limiter } = context;
  const { pathname } = url;

  if (pathname === '/api/health' && req.method === 'GET') {
    sendJson(res, 200, {
      ok: true,
      mode: config.provider,
      storage: 'json',
      timestamp: new Date().toISOString(),
    });
    return;
  }

  if (pathname === '/api/config' && req.method === 'GET') {
    sendJson(res, 200, {
      mode: config.provider,
      defaultFrom: config.twilio.phoneNumber || (config.provider === 'demo' ? '+15550000000' : ''),
      publicBaseUrl: config.publicBaseUrl,
      maxCallsPerMinute: config.maxCallsPerMinute,
      voiceWebhookPath: '/api/webhooks/twilio/voice',
      statusWebhookPath: '/api/webhooks/twilio/status',
    });
    return;
  }

  if (pathname === '/api/calls') {
    if (req.method === 'GET') return listCalls(req, res, url, config, store);
    if (req.method === 'POST') return createCall(req, res, config, store, limiter);
    throw new HttpError(405, 'Method not allowed.');
  }

  const callMatch = pathname.match(/^\/api\/calls\/([^/]+)$/);
  if (callMatch) return getCall(req, res, decodeURIComponent(callMatch[1]), store);

  if (pathname === '/api/webhooks/twilio/status') {
    return statusWebhook(req, res, config, store, pathname);
  }
  if (pathname === '/api/webhooks/twilio/voice') {
    return voiceWebhook(req, res, config, store, pathname);
  }

  throw new HttpError(404, 'API route not found.');
}

async function serveStatic(req, res, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    throw new HttpError(405, 'Method not allowed.');
  }

  let decodedPath;
  try {
    decodedPath = decodeURIComponent(pathname);
  } catch {
    throw new HttpError(400, 'Invalid URL path.');
  }
  const relativePath = decodedPath === '/' ? 'index.html' : decodedPath.replace(/^\/+/, '');
  const filePath = path.resolve(PUBLIC_DIR, relativePath);
  const relativeToPublic = path.relative(PUBLIC_DIR, filePath);
  if (relativeToPublic.startsWith('..') || path.isAbsolute(relativeToPublic)) {
    throw new HttpError(404, 'File not found.');
  }

  let stat;
  try {
    stat = await fs.stat(filePath);
  } catch {
    throw new HttpError(404, 'File not found.');
  }
  if (!stat.isFile()) throw new HttpError(404, 'File not found.');

  const body = await fs.readFile(filePath);
  res.writeHead(200, {
    'Content-Type': CONTENT_TYPES[path.extname(filePath)] || 'application/octet-stream',
    'Content-Length': body.length,
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(req.method === 'HEAD' ? undefined : body);
}

async function handleRequest(req, res, context) {
  let url;
  try {
    url = new URL(req.url || '/', 'http://localhost');
  } catch {
    throw new HttpError(400, 'Invalid request URL.');
  }

  if (url.pathname.startsWith('/api/')) {
    return handleApi(req, res, url, context);
  }
  return serveStatic(req, res, url.pathname);
}

function handleError(error, res) {
  if (res.headersSent) {
    res.destroy();
    return;
  }
  const statusCode = error.statusCode || (error instanceof SyntaxError ? 400 : 500);
  if (statusCode >= 500) console.error(error);
  const message = statusCode >= 500 && !(error instanceof HttpError) && !(error instanceof TwilioError)
    ? 'Internal server error.'
    : error.message;
  sendJson(res, statusCode, { error: message });
}

export async function createApp(config) {
  const store = new CallStore(config.dataFile);
  await store.init();
  const limiter = new RateLimiter(config.maxCallsPerMinute);
  const context = { config, store, limiter };
  const server = http.createServer((req, res) => {
    handleRequest(req, res, context).catch((error) => handleError(error, res));
  });
  return { server, store, config };
}

export async function startServer(config) {
  const app = await createApp(config);
  await new Promise((resolve, reject) => {
    app.server.once('error', reject);
    app.server.listen(config.port, config.host, resolve);
  });
  const address = app.server.address();
  const port = typeof address === 'object' && address ? address.port : config.port;
  console.log(`Relay is running at http://${config.host}:${port}`);
  console.log(`Mode: ${config.provider === 'demo' ? 'demo (calls are simulated)' : 'Twilio live'}`);
  if (config.provider === 'twilio' && !config.publicBaseUrl) {
    console.warn('PUBLIC_BASE_URL is not set; Twilio status callbacks will not be sent.');
  }
  return app;
}
