import path from 'node:path';
import { fileURLToPath } from 'node:url';
import nextEnv from '@next/env';
import createNextIntlPlugin from 'next-intl/plugin';

const withNextIntl = createNextIntlPlugin('./lib/i18n/request.ts');

// Load the single repo-root .env so web and api share one config.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
nextEnv.loadEnvConfig(root);

/** @type {import('next').NextConfig} */
export default withNextIntl({
  transpilePackages: ['@resort/shared'],
  devIndicators: false,
});
