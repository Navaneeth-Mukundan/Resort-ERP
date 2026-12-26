import { buildApp } from './app';
import { connectDb, disconnectDb } from './core/db';
import { loadEnv } from './core/env';

const env = loadEnv();
if (!env.MONGODB_URI) throw new Error('MONGODB_URI is required');

await connectDb(env.MONGODB_URI);
const app = buildApp(env);

const shutdown = async (signal: string) => {
  app.log.info({ signal }, 'shutting down');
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
