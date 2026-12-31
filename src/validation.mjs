export class HttpError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.name = 'HttpError';
    this.statusCode = statusCode;
  }
}

export function validatePhone(value, field = 'phone number') {
  if (typeof value !== 'string') {
    throw new HttpError(400, `${field} is required.`);
  }
  const phone = value.trim();
  // E.164: a leading plus, a non-zero country code, and 7–15 digits total.
  if (!/^\+[1-9]\d{6,14}$/.test(phone)) {
    throw new HttpError(
      400,
      `${field} must use E.164 format, for example +15551234567.`,
    );
  }
  return phone;
}

export function validateCallInput(input, defaultFrom = '') {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new HttpError(400, 'Send a JSON object with call details.');
  }

  const to = validatePhone(input.to, 'Recipient number');
  const from = input.from
    ? validatePhone(input.from, 'Sender number')
    : defaultFrom
      ? validatePhone(defaultFrom, 'Default sender number')
      : '';

  if (!from) {
    throw new HttpError(
      400,
      'Add a sender number or configure TWILIO_PHONE_NUMBER.',
    );
  }

  const businessName = typeof input.businessName === 'string'
    ? input.businessName.trim()
    : '';
  if (!businessName || businessName.length > 120) {
    throw new HttpError(400, 'Business name is required and must be 120 characters or less.');
  }

  const message = typeof input.message === 'string' ? input.message.trim() : '';
  if (!message || message.length > 1000) {
    throw new HttpError(400, 'Message is required and must be 1,000 characters or less.');
  }

  return { to, from, businessName, message };
}

export function escapeXml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

export function buildVoiceTwiML({ message }) {
  return `<?xml version="1.0" encoding="UTF-8"?><Response><Say>${escapeXml(message)}</Say></Response>`;
}

export function isValidStatus(status) {
  return [
    'queued',
    'initiated',
    'ringing',
    'answered',
    'in-progress',
    'completed',
    'canceled',
    'busy',
    'failed',
    'no-answer',
  ].includes(status);
}
