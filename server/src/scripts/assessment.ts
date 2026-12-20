import { readConfig } from '../config/env.ts';
import { connectDatabase, disconnectDatabase } from '../database/connection.ts';
import { populateDemo } from './demo.ts';
import { populateIncidents } from './incident-fixtures.ts';
import { repairSamples } from './repair-samples.ts';

// Deliberately not a startup hook, hosted endpoint or password reset command.
const config = readConfig(process.env);
if (!config.HOSTED_ASSESSMENT || !process.stdout.isTTY || process.env.CI)
  throw new Error(
    'Requires an isolated assessment configuration and private interactive terminal.',
  );
try {
  await connectDatabase(config.MONGODB_URI, config.MONGODB_DNS_SERVER);
  await populateDemo((email, password) => process.stdout.write(email + '    ' + password + '\n'));
  const repaired = await repairSamples();
  console.log('Repaired imported sample references', repaired);
  await populateIncidents();
  console.log('Assessment fixtures ready. Existing accounts were preserved.');
} catch {
  console.error('Assessment setup failed. Verify the dedicated database and index permissions.');
  process.exitCode = 1;
} finally {
  await disconnectDatabase();
}
