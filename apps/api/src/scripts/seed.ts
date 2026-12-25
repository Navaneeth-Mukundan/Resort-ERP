import { randomBytes } from 'node:crypto';
import type { Types } from 'mongoose';
import { connectDb, disconnectDb } from '../core/db';
import { loadEnv } from '../core/env';
import { hashPassword } from '../modules/auth/password';
import { Membership, Organization, Property, User } from '../modules/identity/models';
import { runAsSystem } from '../tenancy/context';

const OWNER_EMAIL = 'owner@demo.resortos.test';

/** A readable random password that satisfies the password policy. */
function generatePassword(): string {
  const words = ['amber', 'coral', 'dune', 'falcon', 'harbor', 'jasmine', 'lagoon', 'oasis', 'palm', 'saffron'];
  const pick = () => words[randomBytes(1)[0]! % words.length]!;
  return `${pick()}-${pick()}-${pick()}-${randomBytes(2).readUInt16BE() % 90 + 10}`;
}

/**
 * Creates (or finds) the demo organization, one property and an owner. Safe to run again: existing rows are
 * kept and the owner's password is only set the first time (or with SEED_RESET_PASSWORD=1).
 */
async function main() {
  const env = loadEnv();
  if (!env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  await connectDb(env.MONGODB_URI);

  let org = await Organization.findOne({ slug: 'demo-resorts' });
  org ??= await Organization.create({ name: 'Demo Resort Group', slug: 'demo-resorts' });

  await runAsSystem(async () => {
    const exists = await Property.exists({ orgId: org._id, slug: 'saadiyat' });
    if (!exists) {
      await Property.create({ orgId: org._id, name: 'Saadiyat Beach Villas', slug: 'saadiyat', location: 'Saadiyat Island, Abu Dhabi' });
    }
  });

  let user = await User.findOne({ email: OWNER_EMAIL });
  let password: string | null = null;
  if (!user) {
    password = process.env.SEED_OWNER_PASSWORD || generatePassword();
    user = await User.create({ email: OWNER_EMAIL, name: 'Demo Owner', passwordHash: await hashPassword(password), passwordChangedAt: new Date() });
  } else if (process.env.SEED_RESET_PASSWORD === '1') {
    password = process.env.SEED_OWNER_PASSWORD || generatePassword();
    await User.updateOne({ _id: user._id }, { passwordHash: await hashPassword(password), failedLogins: 0, lockedUntil: null });
  }

  await runAsSystem(async () => {
    const filter = { orgId: org._id as Types.ObjectId, userId: user._id, propertyId: null, role: 'owner' as const };
    if (!(await Membership.exists(filter))) await Membership.create(filter);
  });

  console.log('\nDemo data ready');
  console.log(`  Organization : ${org.name}`);
  console.log('  Property     : Saadiyat Beach Villas');
  console.log('\nLogin');
  console.log(`  Email        : ${OWNER_EMAIL}`);
  console.log(`  Password     : ${password ?? '(unchanged: set earlier. Run with SEED_RESET_PASSWORD=1 for a new one)'}`);
  console.log(`  Sign in at   : ${env.APP_URL}/login\n`);
  await disconnectDb();
}

main().catch(async (error) => {
  console.error(error);
  await disconnectDb();
  process.exit(1);
});
