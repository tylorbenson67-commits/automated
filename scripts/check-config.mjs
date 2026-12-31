import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig, loadEnvFile, validateLiveWebhookConfig } from '../src/config.mjs';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envFile = path.resolve(process.argv[2] || path.join(projectRoot, '.env'));

try {
  loadEnvFile(envFile);
  const config = loadConfig();
  validateLiveWebhookConfig(config);
  console.log(`Configuration is valid (${config.provider} mode).`);
} catch (error) {
  console.error(`Configuration check failed: ${error.message}`);
  process.exitCode = 1;
}
