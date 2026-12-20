import { readConfig } from '../config/env.ts';
import { connectDatabase, disconnectDatabase } from '../database/connection.ts';
import { assertDemoTarget, populateDemo } from './demo.ts';
import { populateIncidents } from './incident-fixtures.ts';

const config = readConfig(process.env);
assertDemoTarget(config);
try {
  if (!process.stdout.isTTY) throw new Error('INTERACTIVE_ONLY');
  await connectDatabase(config.MONGODB_URI, config.MONGODB_DNS_SERVER);
  await populateDemo((email, password) => {
    // Only an interactive local terminal receives the initial password, never Pino or CI.
    process.stdout.write(email + '    ' + password + '\n');
  }, process.argv.includes('--reset-passwords'));
  if (!process.argv.includes('--reset-passwords'))
    await populateIncidents(process.argv.includes('--showcase'));
  console.log(
    'Demo operation complete. Store any new passwords privately; they will not be shown again.',
  );
} catch (error) {
  console.error(
    error instanceof Error && error.message === 'INTERACTIVE_ONLY'
      ? 'Run this command in a private interactive terminal.'
      : 'Demo operation failed. Check connectivity, permissions and conflicting demo records.',
  );
  process.exitCode = 1;
} finally {
  await disconnectDatabase();
}
