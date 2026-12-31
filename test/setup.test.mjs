import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseEnvContents,
  updateEnvContents,
  validateSetupValues,
} from '../scripts/setup-twilio.mjs';

const values = {
  CALL_PROVIDER: 'twilio',
  TWILIO_ACCOUNT_SID: `AC${'b'.repeat(32)}`,
  TWILIO_AUTH_TOKEN: 'token with # and "quotes"',
  TWILIO_PHONE_NUMBER: '+15551234567',
  PUBLIC_BASE_URL: 'https://calls.example.com',
};

test('updates Twilio settings while preserving unrelated environment values', () => {
  const updated = updateEnvContents('PORT=3100\n# TWILIO_AUTH_TOKEN=old\n', values);
  const parsed = parseEnvContents(updated);
  assert.equal(parsed.PORT, '3100');
  assert.equal(parsed.CALL_PROVIDER, 'twilio');
  assert.equal(parsed.TWILIO_AUTH_TOKEN, values.TWILIO_AUTH_TOKEN);
  assert.equal(parsed.PUBLIC_BASE_URL, values.PUBLIC_BASE_URL);
  assert.doesNotThrow(() => validateSetupValues(parsed));
});

test('rejects insecure setup webhook URLs before writing', () => {
  assert.throws(
    () => validateSetupValues({ ...values, PUBLIC_BASE_URL: 'http://calls.example.com' }),
    /must use HTTPS/,
  );
});
