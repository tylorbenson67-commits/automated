import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import {
  buildVoiceTwiML,
  validateCallInput,
  validatePhone,
} from '../src/validation.mjs';
import { verifyTwilioSignature } from '../src/twilio.mjs';

test('validates and normalizes a complete call', () => {
  const result = validateCallInput({
    to: ' +15551234567 ',
    businessName: '  Acme Dental  ',
    message: '  Your appointment is tomorrow.  ',
  }, '+15550000000');

  assert.deepEqual(result, {
    to: '+15551234567',
    from: '+15550000000',
    businessName: 'Acme Dental',
    message: 'Your appointment is tomorrow.',
  });
});

test('rejects malformed phone numbers and empty scripts', () => {
  assert.throws(() => validatePhone('555-123-4567'), /E\.164/);
  assert.throws(
    () => validateCallInput({ to: '+15551234567', from: '+15550000000', businessName: 'Acme', message: '' }),
    /Message is required/,
  );
});

test('escapes script content before putting it in TwiML', () => {
  const xml = buildVoiceTwiML({ message: 'Hello <team> & "friends"' });
  assert.match(xml, /Hello &lt;team&gt; &amp; &quot;friends&quot;/);
  assert.doesNotMatch(xml, /<team>/);
});

test('verifies the Twilio POST signature algorithm', () => {
  const url = 'https://calls.example.com/api/webhooks/twilio/status';
  const rawBody = 'CallSid=CA123&CallStatus=completed';
  const data = `${url}CallSidCA123CallStatuscompleted`;
  const signature = createHmac('sha1', 'test-token').update(data).digest('base64');

  assert.equal(verifyTwilioSignature({ url, rawBody, signature, authToken: 'test-token' }), true);
  assert.equal(verifyTwilioSignature({ url, rawBody, signature: 'bad', authToken: 'test-token' }), false);
});
