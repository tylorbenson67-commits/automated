import { loadConfig, loadEnvFile } from './src/config.mjs';
import { startServer } from './src/server.mjs';

try {
  loadEnvFile();
  const config = loadConfig();
  const app = await startServer(config);

  const shutdown = async () => {
    await new Promise((resolve) => app.server.close(resolve));
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
} catch (error) {
  console.error(`Unable to start Relay: ${error.message}`);
  process.exitCode = 1;
}
