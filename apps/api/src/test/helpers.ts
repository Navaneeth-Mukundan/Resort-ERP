import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import mongoose, { Types } from 'mongoose';
import { inject } from 'vitest';
import type { RoleRef } from '@resort/shared';
import { buildApp } from '../app';
import type { AppDeps } from '../app';
import { createTokens } from '../auth/tokens';
import { disconnectDb } from '../core/db';
import { hashPassword } from '../modules/auth/password';
import { loadEnv } from '../core/env';
import { Membership, Organization, User } from '../modules/identity/models';
import { ConsoleMailer } from '../modules/mail/mailer';
import { runAsSystem } from '../tenancy/context';

export const TEST_SECRET = 'test-secret-test-secret-test-secret-123456';

export function testEnv(extra: Record<string, string> = {}) {
  return loadEnv({ NODE_ENV: 'test', JWT_SECRET: TEST_SECRET, API_URL: 'http://api.test', RATE_LIMIT_ENABLED: 'false', ...extra });
}

/** Connects to a database unique to this test file inside the shared in-memory server. */
export async function connectTestDb(): Promise<void> {
  await mongoose.connect(inject('mongoUri'), { dbName: `t_${randomUUID().replace(/-/g, '')}` });
  await Promise.all(Object.values(mongoose.models).map((m) => m.init()));
}

export { disconnectDb };

export interface TestOrg {
  orgId: string;
  propertyA: string;
  propertyB: string;
}

export const newId = (): string => new Types.ObjectId().toHexString();

export async function createOrg(name: string): Promise<TestOrg> {
  const org = await Organization.create({ name, slug: `${name.toLowerCase()}-${newId().slice(-6)}` });
  return { orgId: String(org._id), propertyA: newId(), propertyB: newId() };
}

/** Creates a user with one grant (role, optionally limited to a property) and returns a bearer token. */
export async function createUserWithRole(
  orgId: string,
  role: RoleRef,
  options: { propertyId?: string | null; status?: 'active' | 'disabled'; password?: string; email?: string } = {},
): Promise<{ userId: string; email: string; token: string; headers: { authorization: string } }> {
  const email = options.email ?? `${newId()}@example.test`;
  const user = await User.create({
    email,
    name: `${role} user`,
    status: options.status ?? 'active',
    ...(options.password ? { passwordHash: await hashPassword(options.password) } : {}),
  });
  const userId = String(user._id);
  await runAsSystem(() =>
    Membership.create({
      orgId: new Types.ObjectId(orgId),
      userId: user._id,
      propertyId: options.propertyId ? new Types.ObjectId(options.propertyId) : null,
      role,
    }),
  );
  const token = await createTokens(TEST_SECRET).signAccessToken({ userId, orgId });
  return { userId, email, token, headers: { authorization: `Bearer ${token}` } };
}

export async function tokenFor(userId: string, orgId: string): Promise<{ authorization: string }> {
  return { authorization: `Bearer ${await createTokens(TEST_SECRET).signAccessToken({ userId, orgId }) }` };
}

export async function testApp(deps: AppDeps & { env?: Record<string, string> } = {}) {
  const uploadDir = await mkdtemp(path.join(tmpdir(), 'resort-test-'));
  const mailer = new ConsoleMailer('test@localhost', { info: () => undefined });
  const app = buildApp(testEnv({ UPLOAD_DIR: uploadDir, ...deps.env }), { mailer, ...deps });
  await app.ready();
  return {
    app,
    mailer,
    uploadDir,
    async close() {
      await app.close();
      await rm(uploadDir, { recursive: true, force: true });
    },
  };
}

/** Builds a multipart/form-data body by hand for `app.inject`. */
export function multipartBody(parts: { name: string; value?: string; filename?: string; type?: string; data?: Buffer }[]) {
  const boundary = `----test${randomUUID().replace(/-/g, '')}`;
  const chunks: Buffer[] = [];
  for (const p of parts) {
    chunks.push(Buffer.from(`--${boundary}\r\n`));
    if (p.filename) {
      chunks.push(
        Buffer.from(
          `Content-Disposition: form-data; name="${p.name}"; filename="${p.filename}"\r\nContent-Type: ${p.type ?? 'application/octet-stream'}\r\n\r\n`,
        ),
        p.data ?? Buffer.alloc(0),
        Buffer.from('\r\n'),
      );
    } else {
      chunks.push(Buffer.from(`Content-Disposition: form-data; name="${p.name}"\r\n\r\n${p.value ?? ''}\r\n`));
    }
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return { payload: Buffer.concat(chunks), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
}

export const PNG_BYTES = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('fake png body'),
]);
