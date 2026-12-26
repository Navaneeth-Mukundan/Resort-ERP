import { buildApp } from './app';
import { connectDb, disconnectDb } from './core/db';
import { loadEnv } from './core/env';
import { remindExpiringDocuments } from './modules/employees/documents';
import { remindOpenDays } from './modules/night-audit/service';

const env = loadEnv();
if (!env.MONGODB_URI) throw new Error('MONGODB_URI is required');

await connectDb(env.MONGODB_URI);
const app = buildApp(env);

const remind = () => {
  void remindOpenDays(app).catch((err: unknown) => app.log.error(err, 'night audit reminder failed'));
  void remindExpiringDocuments(app).catch((err: unknown) => app.log.error(err, 'document expiry reminder failed'));
};
const reminder = setInterval(remind, 10 * 60_000);

const shutdown = async (signal: string) => {
  app.log.info({ signal }, 'shutting down');
  clearInterval(reminder);
  await app.close();
  await disconnectDb();
  process.exit(0);
};
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

app.listen({ port: env.API_PORT, host: env.API_HOST }).catch((err) => {
  app.log.error(err);
  process.exit(1);
});
