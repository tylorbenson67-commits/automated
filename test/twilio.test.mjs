import test from 'node:test';
import assert from 'node:assert/strict';
import { createTwilioCall } from '../src/twilio.mjs';

test('creates a Twilio call with valid callback events and escaped TwiML', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  let request;
  globalThis.fetch = async (url, options) => {
    request = { url, options };
    return {
      ok: true,
      json: async () => ({ sid: 'CA1234567890', status: 'queued' }),
    };
  };

  const config = {
    publicBaseUrl: 'https://calls.example.com',
    twilio: {
      accountSid: 'AC1234567890',
      authToken: 'test-token',
      phoneNumber: '+15550000000',
    },
  };
  const result = await createTwilioCall(config, {
    to: '+15551234567',
    from: '+15550000000',
    message: 'Hello <team> & friends',
  });

  assert.equal(result.sid, 'CA1234567890');
  assert.match(request.url, /\/Calls\.json$/);
  const form = new URLSearchParams(request.options.body);
  assert.deepEqual(form.getAll('StatusCallbackEvent'), [
    'initiated', 'ringing', 'answered', 'completed',
  ]);
  assert.equal(form.get('StatusCallback'), 'https://calls.example.com/api/webhooks/twilio/status');
  assert.match(form.get('Twiml'), /Hello &lt;team&gt; &amp; friends/);
});
