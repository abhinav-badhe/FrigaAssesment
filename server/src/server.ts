import { createApp } from './app.ts';
import { readConfig } from './config/env.ts';
import { connectDatabase, disconnectDatabase } from './database/connection.ts';
import { logger } from './middleware/http.ts';

import { Monitor } from './modules/monitoring/engine.ts';
import { LiveUpdates } from './realtime/live.ts';
const config = readConfig(process.env);
const production = config.NODE_ENV === 'production';
const live = new LiveUpdates();
const monitor = new Monitor(config, live);
const server = createApp(config, live, monitor).listen(
  config.PORT,
  production ? '0.0.0.0' : '127.0.0.1',
  () => {
    logger.info({ port: config.PORT }, 'HTTP server listening');
  },
);
live.attach(server, config);
let closing = false;
let retry: NodeJS.Timeout | undefined;
async function connect() {
  if (!config.MONGODB_URI) {
    logger.warn('Set MONGODB_URI to enable database operations');
    return;
  }
  try {
    await connectDatabase(config.MONGODB_URI, config.MONGODB_DNS_SERVER);
    if (closing) {
      await disconnectDatabase();
      return;
    }
    await monitor.start();
    if (monitor.running)
      logger.info(
        { intervalSeconds: config.CHECK_INTERVAL_SECONDS },
        'Local service monitoring started',
      );
    logger.info('MongoDB connected and indexes ready');
  } catch {
    logger.error('Database unavailable. Verify MONGODB_URI, network access and index permissions.');
    await disconnectDatabase();
    if (!closing) retry = setTimeout(connect, 15000);
  }
}
void connect();

async function shutdown() {
  if (closing) return;
  closing = true;
  clearTimeout(retry);
  const deadline = setTimeout(() => server.closeAllConnections(), 8000);
  deadline.unref();
  const stopped = monitor.stop();
  await live.close();
  await stopped;
  await disconnectDatabase();
  clearTimeout(deadline);
  logger.info('Server stopped');
}
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
server.on('error', () => {
  logger.error('HTTP server failed to start. Check PORT.');
  process.exitCode = 1;
  shutdown();
});
