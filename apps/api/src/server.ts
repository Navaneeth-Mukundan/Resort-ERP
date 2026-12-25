import { buildApp } from './app';
import { loadEnv } from './core/env';

const env = loadEnv();
const app = buildApp(env);

app.listen({ port: env.API_PORT, host: '0.0.0.0' }).catch((err) => {
  app.log.error(err);
  process.exit(1);
});
