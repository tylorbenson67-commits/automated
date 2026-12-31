import { createHmac, timingSafeEqual } from 'node:crypto';
import { buildVoiceTwiML } from './validation.mjs';

export class TwilioError extends Error {
  constructor(message, statusCode = 502) {
    super(message);
    this.name = 'TwilioError';
    this.statusCode = statusCode;
  }
}

export async function createTwilioCall(config, call) {
  const { accountSid, authToken, phoneNumber } = config.twilio;
  const form = new URLSearchParams({
    To: call.to,
    From: call.from || phoneNumber,
    Twiml: buildVoiceTwiML(call),
  });

  if (config.publicBaseUrl) {
    form.set('StatusCallback', `${config.publicBaseUrl}/api/webhooks/twilio/status`);
    form.set('StatusCallbackMethod', 'POST');
    for (const event of ['initiated', 'ringing', 'answered', 'completed']) {
      form.append('StatusCallbackEvent', event);
    }
  }

  let response;
  try {
    response = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Calls.json`,
      {
        method: 'POST',
        headers: {
          Authorization: `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString('base64')}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: form,
        signal: AbortSignal.timeout(15_000),
      },
    );
  } catch (error) {
    throw new TwilioError(`Could not reach Twilio: ${error.message}`);
  }

  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const providerMessage = result.message || `Twilio returned HTTP ${response.status}.`;
    throw new TwilioError(providerMessage);
  }
  if (!result.sid) throw new TwilioError('Twilio did not return a call SID.');

  return result;
}

/**
 * Verify Twilio's POST webhook signature. The URL must not include a query string.
 */
export function verifyTwilioSignature({ url, rawBody, signature, authToken }) {
  if (!signature || !authToken || typeof rawBody !== 'string') return false;

  const params = new URLSearchParams(rawBody);
  const entries = [...params.entries()].sort(([a], [b]) => a.localeCompare(b));
  let data = url;
  for (const [key, value] of entries) data += `${key}${value}`;

  const expected = createHmac('sha1', authToken).update(data).digest('base64');
  const actualBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expected);
  return actualBuffer.length === expectedBuffer.length &&
    timingSafeEqual(actualBuffer, expectedBuffer);
}
