import { randomBytes } from 'node:crypto';
import type { Types } from 'mongoose';
import { connectDb, disconnectDb } from '../core/db';
import { loadEnv } from '../core/env';
import { hashPassword } from '../modules/auth/password';
import { Membership, Organization, Property, User } from '../modules/identity/models';
import { Unit, UnitType } from '../modules/properties/models';
import { runAsSystem } from '../tenancy/context';

interface SeedProperty {
  name: string;
  slug: string;
  code: string;
  type: 'resort' | 'villa_compound' | 'hotel';
  location: string;
  city: string;
  checkInTime: string;
  checkOutTime: string;
  types: { name: string; category: 'room' | 'suite' | 'villa' | 'apartment'; occupancy: number; baseRate: number; units: string[] }[];
}

const SEED_PROPERTIES: SeedProperty[] = [
  {
    name: 'Saadiyat Beach Villas',
    slug: 'saadiyat',
    code: 'SBV',
    type: 'villa_compound',
    location: 'Saadiyat Island, Abu Dhabi',
    city: 'Abu Dhabi',
    checkInTime: '15:00',
    checkOutTime: '12:00',
    types: [
      { name: 'Beach Villa', category: 'villa', occupancy: 4, baseRate: 280000, units: ['BV-01', 'BV-02', 'BV-03', 'BV-04'] },
      { name: 'Garden Suite', category: 'suite', occupancy: 2, baseRate: 150000, units: ['GS-01', 'GS-02'] },
    ],
  },
  {
    name: 'Yas Marina Resort',
    slug: 'yas',
    code: 'YMR',
    type: 'resort',
    location: 'Yas Island, Abu Dhabi',
    city: 'Abu Dhabi',
    checkInTime: '14:00',
    checkOutTime: '11:00',
    types: [
      { name: 'Deluxe Room', category: 'room', occupancy: 2, baseRate: 90000, units: ['101', '102', '103', '104', '105'] },
      { name: 'Marina Suite', category: 'suite', occupancy: 3, baseRate: 210000, units: ['201', '202'] },
    ],
  },
];

/** Creates each demo property (and its unit types and units) if missing, and fills in details on older rows. */
async function seedProperties(orgId: Types.ObjectId): Promise<void> {
  await runAsSystem(async () => {
    for (const def of SEED_PROPERTIES) {
      const details = {
        code: def.code,
        type: def.type,
        status: 'active' as const,
        setupStep: 'staff' as const,
        location: def.location,
        'address.city': def.city,
        'address.emirate': 'abu_dhabi',
        checkInTime: def.checkInTime,
        checkOutTime: def.checkOutTime,
      };
      let property = await Property.findOne({ orgId, slug: def.slug });
      if (!property) {
        property = await Property.create({ orgId, name: def.name, slug: def.slug, ...details, address: { city: def.city } });
      } else if (!property.code) {
        await Property.updateOne({ _id: property._id }, { $set: details });
      }
      for (const t of def.types) {
        let type = await UnitType.findOne({ orgId, propertyId: property._id, name: t.name });
        type ??= await UnitType.create({
          orgId,
          propertyId: property._id,
          name: t.name,
          category: t.category,
          defaultOccupancy: t.occupancy,
          baseRate: t.baseRate,
        });
        for (const name of t.units) {
          if (!(await Unit.exists({ orgId, propertyId: property._id, name }))) {
            await Unit.create({ orgId, propertyId: property._id, unitTypeId: type._id, name });
          }
        }
      }
    }
  });
}

const OWNER_EMAIL = 'owner@demo.resortos.test';

/** A readable random password that satisfies the password policy. */
function generatePassword(): string {
  const words = ['amber', 'coral', 'dune', 'falcon', 'harbor', 'jasmine', 'lagoon', 'oasis', 'palm', 'saffron'];
  const pick = () => words[randomBytes(1)[0]! % words.length]!;
  return `${pick()}-${pick()}-${pick()}-${randomBytes(2).readUInt16BE() % 90 + 10}`;
}

/**
 * Creates (or finds) the demo organization, two properties (with unit types and units) and an owner. Safe to run again: existing rows are
 * kept and the owner's password is only set the first time (or with SEED_RESET_PASSWORD=1).
 */
async function main() {
  const env = loadEnv();
  if (!env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  await connectDb(env.MONGODB_URI);

  let org = await Organization.findOne({ slug: 'demo-resorts' });
  org ??= await Organization.create({ name: 'Demo Resort Group', slug: 'demo-resorts' });

  await seedProperties(org._id as Types.ObjectId);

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
  console.log(`  Properties   : ${SEED_PROPERTIES.map((p) => p.name).join(', ')}`);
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
