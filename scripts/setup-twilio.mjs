import { existsSync, readFileSync } from 'node:fs';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadConfig, validateLiveWebhookConfig } from '../src/config.mjs';

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_ENV_FILE = path.join(PROJECT_ROOT, '.env');
const EXAMPLE_ENV_FILE = path.join(PROJECT_ROOT, '.env.example');

function parseEnvValue(rawValue) {
  let value = rawValue.trim();
  if (value.startsWith('"') && value.endsWith('"')) {
    try {
      return JSON.parse(value);
    } catch {
      return value.slice(1, -1);
    }
  }
  if (value.startsWith("'") && value.endsWith("'")) return value.slice(1, -1);
  return value.replace(/\s+#.*$/, '').trim();
}

export function parseEnvContents(contents) {
  const values = {};
  for (const rawLine of String(contents || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (match) values[match[1]] = parseEnvValue(match[2]);
  }
  return values;
}

function serializeEnvValue(value) {
  const stringValue = String(value);
  return /[\s"'#\\]/.test(stringValue) ? JSON.stringify(stringValue) : stringValue;
}

export function updateEnvContents(contents, values) {
  const lines = String(contents || '').split(/\r?\n/);
  const seen = new Set();
  const updated = lines.map((line) => {
    const match = line.match(/^(\s*)(?:#\s*)?(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)(\s*=\s*).*$/);
    if (!match || !Object.hasOwn(values, match[2])) return line;
    const key = match[2];
    seen.add(key);
    return `${match[1]}${key}${match[3]}${serializeEnvValue(values[key])}`;
  });

  for (const [key, value] of Object.entries(values)) {
    if (!seen.has(key)) updated.push(`${key}=${serializeEnvValue(value)}`);
  }
  while (updated.length && updated.at(-1) === '') updated.pop();
  return `${updated.join('\n')}\n`;
}

export function validateSetupValues(values) {
  const config = loadConfig({
    CALL_PROVIDER: 'twilio',
    TWILIO_ACCOUNT_SID: values.TWILIO_ACCOUNT_SID,
    TWILIO_AUTH_TOKEN: values.TWILIO_AUTH_TOKEN,
    TWILIO_PHONE_NUMBER: values.TWILIO_PHONE_NUMBER,
    PUBLIC_BASE_URL: values.PUBLIC_BASE_URL,
  });
  validateLiveWebhookConfig(config);
  return config;
}

async function readBaseContents(envFile) {
  if (existsSync(envFile)) return fs.readFile(envFile, 'utf8');
  try {
    return await fs.readFile(EXAMPLE_ENV_FILE, 'utf8');
  } catch {
    return '';
  }
}

async function writeEnvFile(envFile, contents) {
  await fs.mkdir(path.dirname(envFile), { recursive: true });
  const temporaryFile = `${envFile}.${process.pid}.tmp`;
  await fs.writeFile(temporaryFile, contents, { encoding: 'utf8', mode: 0o600 });
  await fs.rename(temporaryFile, envFile);
  await fs.chmod(envFile, 0o600);
}

async function main() {
  const envFile = path.resolve(process.argv[2] || DEFAULT_ENV_FILE);
  const nonInteractive = process.env.TWILIO_SETUP_NONINTERACTIVE === '1';
  const baseContents = await readBaseContents(envFile);
  const current = parseEnvContents(baseContents);
  const values = {
    CALL_PROVIDER: 'twilio',
    TWILIO_ACCOUNT_SID: process.env.TWILIO_ACCOUNT_SID || current.TWILIO_ACCOUNT_SID || '',
    TWILIO_AUTH_TOKEN: process.env.TWILIO_AUTH_TOKEN || current.TWILIO_AUTH_TOKEN || '',
    TWILIO_PHONE_NUMBER: process.env.TWILIO_PHONE_NUMBER || current.TWILIO_PHONE_NUMBER || '',
    PUBLIC_BASE_URL: process.env.PUBLIC_BASE_URL || current.PUBLIC_BASE_URL || '',
  };

  if (!nonInteractive && !process.stdin.isTTY) {
    const [sid = '', token = '', phone = '', publicUrl = ''] = readFileSync(0, 'utf8').split(/\r?\n/);
    if (sid.trim()) values.TWILIO_ACCOUNT_SID = sid.trim();
    if (token.trim()) values.TWILIO_AUTH_TOKEN = token.trim();
    if (phone.trim()) values.TWILIO_PHONE_NUMBER = phone.trim();
    if (publicUrl.trim()) values.PUBLIC_BASE_URL = publicUrl.trim();
  } else if (!nonInteractive) {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
      terminal: true,
    });
    const question = (prompt, hidden = false, defaultValue = '') => new Promise((resolve) => {
      if (hidden) {
        process.stdout.write(`${prompt}: `);
        rl._writeToOutput = (value) => {
          if (value === '\n' || value === '\r\n') process.stdout.write(value);
        };
        rl.question('', (answer) => resolve(answer || defaultValue));
        return;
      }
      rl._writeToOutput = (value) => process.stdout.write(value);
      const defaultLabel = defaultValue ? ` [${defaultValue}]` : '';
      rl.question(`${prompt}${defaultLabel}: `, (answer) => resolve(answer || defaultValue));
    });

    try {
      values.TWILIO_ACCOUNT_SID = (await question(
        'Twilio Account SID',
        false,
        values.TWILIO_ACCOUNT_SID,
      )).trim();
      values.TWILIO_AUTH_TOKEN = (await question(
        'Twilio Auth Token',
        true,
        values.TWILIO_AUTH_TOKEN,
      )).trim();
      values.TWILIO_PHONE_NUMBER = (await question(
        'Twilio phone number (E.164)',
        false,
        values.TWILIO_PHONE_NUMBER,
      )).trim();
      values.PUBLIC_BASE_URL = (await question(
        'Public HTTPS base URL',
        false,
        values.PUBLIC_BASE_URL,
      )).trim();
    } finally {
      rl.close();
    }
  }

  let config;
  try {
    config = validateSetupValues(values);
  } catch (error) {
    throw new Error(`Configuration validation failed: ${error.message}`);
  }

  const updatedContents = updateEnvContents(baseContents, values);
  await writeEnvFile(envFile, updatedContents);
  console.log(`Wrote validated Twilio settings to ${envFile}`);
  console.log('Run npm run config:check to verify the saved configuration.');
  console.log(`Set the Twilio voice webhook to ${config.publicBaseUrl}/api/webhooks/twilio/voice using HTTP POST.`);
}

const isMain = process.argv[1]
  && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMain) {
  main().catch((error) => {
    console.error(`Twilio setup failed: ${error.message}`);
    process.exitCode = 1;
  });
}
