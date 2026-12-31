import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { validatePhone } from './validation.mjs';

/**
 * Load a small, dotenv-compatible .env file without adding a dependency.
 * Existing environment variables always win, which makes secret injection safe.
 */
export function loadEnvFile(filePath = path.resolve('.env')) {
  if (!existsSync(filePath)) return;

  const lines = readFileSync(filePath, 'utf8').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

    const match = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match || process.env[match[1]] !== undefined) continue;

    let value = match[2].trim();
    if (value.startsWith('"') && value.endsWith('"')) {
      try {
        value = JSON.parse(value);
      } catch {
        value = value.slice(1, -1);
      }
    } else if (value.startsWith("'") && value.endsWith("'")) {
      value = value.slice(1, -1);
    } else {
      value = value.replace(/\s+#.*$/, '').trim();
    }
    process.env[match[1]] = value;
  }
}

function positiveInteger(value, fallback, name) {
  if (value === undefined || value === '') return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`${name} must be a positive integer.`);
  }
  return parsed;
}

export function loadConfig(env = process.env) {
  const provider = (env.CALL_PROVIDER || 'demo').trim().toLowerCase();
  if (provider !== 'demo' && provider !== 'twilio') {
    throw new Error('CALL_PROVIDER must be either "demo" or "twilio".');
  }

  const publicBaseUrl = (env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');
  if (publicBaseUrl) {
    try {
      const url = new URL(publicBaseUrl);
      if (url.protocol !== 'https:' && url.protocol !== 'http:') {
        throw new Error('unsupported protocol');
      }
    } catch {
      throw new Error('PUBLIC_BASE_URL must be a valid HTTP(S) URL.');
    }
  }

  const config = {
    provider,
    host: env.HOST || '127.0.0.1',
    port: positiveInteger(env.PORT, 3000, 'PORT'),
    dataFile: path.resolve(env.DATA_FILE_PATH || 'data/calls.json'),
    maxCallsPerMinute: positiveInteger(
      env.MAX_CALLS_PER_MINUTE,
      10,
      'MAX_CALLS_PER_MINUTE',
    ),
    publicBaseUrl,
    voiceGreeting:
      env.CALL_GREETING ||
      'Thank you for calling. This is an automated business call.',
    twilio: {
      accountSid: env.TWILIO_ACCOUNT_SID || '',
      authToken: env.TWILIO_AUTH_TOKEN || '',
      phoneNumber: env.TWILIO_PHONE_NUMBER || '',
    },
  };

  if (provider === 'twilio') {
    const missing = [
      ['TWILIO_ACCOUNT_SID', config.twilio.accountSid],
      ['TWILIO_AUTH_TOKEN', config.twilio.authToken],
      ['TWILIO_PHONE_NUMBER', config.twilio.phoneNumber],
    ]
      .filter(([, value]) => !value)
      .map(([name]) => name);

    if (missing.length) {
      throw new Error(`Missing Twilio configuration: ${missing.join(', ')}`);
    }
    if (!/^AC[0-9a-fA-F]{32}$/.test(config.twilio.accountSid)) {
      throw new Error('TWILIO_ACCOUNT_SID must be AC followed by 32 hexadecimal characters.');
    }
    try {
      validatePhone(config.twilio.phoneNumber, 'TWILIO_PHONE_NUMBER');
    } catch (error) {
      throw new Error(error.message);
    }
  }

  return config;
}

export function validateLiveWebhookConfig(config) {
  if (config.provider !== 'twilio') return;
  if (!config.publicBaseUrl) {
    throw new Error('PUBLIC_BASE_URL is required for live Twilio webhooks.');
  }
  if (new URL(config.publicBaseUrl).protocol !== 'https:') {
    throw new Error('PUBLIC_BASE_URL must use HTTPS for live Twilio webhooks.');
  }
}
