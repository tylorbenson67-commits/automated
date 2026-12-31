import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig, validateLiveWebhookConfig } from '../src/config.mjs';

const validEnv = {
  CALL_PROVIDER: 'twilio',
  TWILIO_ACCOUNT_SID: `AC${'a'.repeat(32)}`,
  TWILIO_AUTH_TOKEN: 'test-token',
  TWILIO_PHONE_NUMBER: '+15551234567',
  PUBLIC_BASE_URL: 'https://calls.example.com',
};

test('accepts valid live Twilio configuration', () => {
  const config = loadConfig(validEnv);
  assert.equal(config.provider, 'twilio');
  assert.equal(config.twilio.phoneNumber, '+15551234567');
  assert.doesNotThrow(() => validateLiveWebhookConfig(config));
});

test('rejects malformed Twilio SID and phone number', () => {
  assert.throws(
    () => loadConfig({ ...validEnv, TWILIO_ACCOUNT_SID: 'ACshort' }),
    /TWILIO_ACCOUNT_SID/,
  );
  assert.throws(
    () => loadConfig({ ...validEnv, TWILIO_PHONE_NUMBER: '555-123-4567' }),
    /E\.164/,
  );
});

test('requires a public HTTPS webhook URL for live setup', () => {
  const withoutUrl = loadConfig({ ...validEnv, PUBLIC_BASE_URL: '' });
  assert.throws(() => validateLiveWebhookConfig(withoutUrl), /PUBLIC_BASE_URL is required/);

  const insecureUrl = loadConfig({ ...validEnv, PUBLIC_BASE_URL: 'http://calls.example.com' });
  assert.throws(() => validateLiveWebhookConfig(insecureUrl), /must use HTTPS/);
});
