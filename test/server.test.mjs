import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { loadConfig } from '../src/config.mjs';
import { createApp } from '../src/server.mjs';

async function makeTestApp(t) {
  const directory = await mkdtemp(path.join(tmpdir(), 'relay-test-'));
  const config = loadConfig({
    CALL_PROVIDER: 'demo',
    DATA_FILE_PATH: path.join(directory, 'calls.json'),
    MAX_CALLS_PER_MINUTE: '100',
  });
  const app = await createApp(config);
  await new Promise((resolve, reject) => {
    app.server.once('error', reject);
    app.server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = app.server.address();
  t.after(async () => {
    await new Promise((resolve) => app.server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  });
  return { ...app, baseUrl: `http://127.0.0.1:${port}` };
}

test('serves the dashboard and health endpoint', async (t) => {
  const { baseUrl } = await makeTestApp(t);
  const page = await fetch(`${baseUrl}/`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Relay/);

  const health = await fetch(`${baseUrl}/api/health`);
  assert.equal(health.status, 200);
  const healthData = await health.json();
  assert.equal(healthData.ok, true);
  assert.equal(healthData.mode, 'demo');
  assert.equal(healthData.storage, 'json');
  assert.equal(typeof healthData.timestamp, 'string');
});

test('creates a demo call and returns aggregate stats', async (t) => {
  const { baseUrl } = await makeTestApp(t);
  const response = await fetch(`${baseUrl}/api/calls`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      to: '+15551234567',
      businessName: 'Acme Dental',
      message: 'This is a test reminder.',
    }),
  });
  assert.equal(response.status, 201);
  const created = await response.json();
  assert.equal(created.call.status, 'completed');
  assert.equal(created.call.demo, true);
  assert.equal(created.call.from, '+15550000000');

  const list = await fetch(`${baseUrl}/api/calls`);
  const data = await list.json();
  assert.equal(data.calls.length, 1);
  assert.equal(data.stats.total, 1);
  assert.equal(data.stats.completed, 1);
  assert.equal(data.stats.completionRate, 100);
});

test('applies a Twilio status callback to the stored call', async (t) => {
  const { baseUrl, store } = await makeTestApp(t);
  const now = new Date().toISOString();
  await store.create({
    id: 'internal-call-id',
    twilioSid: 'CA1234567890',
    to: '+15551234567',
    from: '+15550000000',
    businessName: 'Acme Dental',
    message: 'Test script',
    direction: 'outbound',
    status: 'queued',
    provider: 'demo',
    duration: 0,
    error: null,
    demo: true,
    createdAt: now,
    updatedAt: now,
  });

  const response = await fetch(`${baseUrl}/api/webhooks/twilio/status`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      CallSid: 'CA1234567890',
      CallStatus: 'completed',
      CallDuration: '17',
    }),
  });
  assert.equal(response.status, 200);
  const updated = await store.get('internal-call-id');
  assert.equal(updated.status, 'completed');
  assert.equal(updated.duration, 17);
});

test('returns a useful error for invalid call input', async (t) => {
  const { baseUrl } = await makeTestApp(t);
  const response = await fetch(`${baseUrl}/api/calls`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ to: 'not-a-phone', businessName: 'Acme', message: 'Hello' }),
  });
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /E\.164/);
});
