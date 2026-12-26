import { buildApp } from './app';
import { connectDbWithRetry, disconnectDb } from './core/db';
import { loadEnv } from './core/env';
import { remindExpiringDocuments } from './modules/employees/documents';
import { sendDueWebhooks } from './modules/integrations/webhooks';
import { remindUnpaidDeposits } from './modules/notifications/service';
import { remindOpenDays } from './modules/night-audit/service';

const env = loadEnv();
if (!env.MONGODB_URI) throw new Error('MONGODB_URI is required');

const app = buildApp(env);

// Request and job errors are caught where they happen. This is for the ones that escape: Node would end the process.
process.on('unhandledRejection', (err) => app.log.error({ err }, 'unhandled promise rejection, the API keeps running'));
process.on('uncaughtException', (err) => app.log.error({ err }, 'uncaught exception, the API keeps running'));

const remind = () => {
  void remindOpenDays(app).catch((err: unknown) => app.log.error(err, 'night audit reminder failed'));
  void remindUnpaidDeposits(app).catch((err: unknown) => app.log.error(err, 'deposit reminder failed'));
  void remindExpiringDocuments(app).catch((err: unknown) => app.log.error(err, 'document expiry reminder failed'));
};
const reminder = setInterval(remind, 10 * 60_000);
const webhooks = setInterval(() => void sendDueWebhooks(app).catch((err: unknown) => app.log.error(err, 'webhooks failed')), 60_000);

const shutdown = async (signal: string) => {
  app.log.info({ signal }, 'shutting down');
  clearInterval(reminder);
  clearInterval(webhooks);
  try {
    await app.close();
    await disconnectDb();
    process.exit(0);
  } catch (err) {
    app.log.error({ err }, 'shutdown failed');
    process.exit(1);
  }
};
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

app.listen({ port: env.API_PORT, host: env.API_HOST }).catch((err) => {
  app.log.error(err);
  process.exit(1);
});

void connectDbWithRetry(env.MONGODB_URI, app.log);
