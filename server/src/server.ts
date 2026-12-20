import { createApp } from './app.ts';
import { readConfig } from './config/env.ts';
import { connectDatabase, disconnectDatabase } from './database/connection.ts';
import { logger } from './middleware/http.ts';

const config = readConfig(process.env);
const production = config.NODE_ENV === 'production';
const server = createApp(config).listen(config.PORT, production ? '0.0.0.0' : '127.0.0.1', () => {
  logger.info({ port: config.PORT }, 'HTTP server listening');
});
let closing = false;
let retry: NodeJS.Timeout | undefined;
async function connect() {
  if (!config.MONGODB_URI) {
    logger.warn('Set MONGODB_URI to enable database operations');
    return;
  }
  try {
    await connectDatabase(config.MONGODB_URI, config.MONGODB_DNS_SERVER);
    logger.info('MongoDB connected and indexes ready');
  } catch {
    logger.error('Database unavailable. Verify MONGODB_URI, network access and index permissions.');
    await disconnectDatabase();
    if (!closing) retry = setTimeout(connect, 15000);
  }
}
void connect();

function shutdown() {
  if (closing) return;
  closing = true;
  clearTimeout(retry);
  const deadline = setTimeout(() => server.closeAllConnections(), 8000);
  deadline.unref();
  server.close(async () => {
    await disconnectDatabase();
    clearTimeout(deadline);
    logger.info('Server stopped');
  });
}
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
server.on('error', () => {
  logger.error('HTTP server failed to start. Check PORT.');
  process.exitCode = 1;
  shutdown();
});
