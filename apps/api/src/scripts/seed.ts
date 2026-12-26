import { randomBytes } from 'node:crypto';
import type { Types } from 'mongoose';
import type { UnitFeature } from '@resort/shared';
import { connectDb, disconnectDb } from '../core/db';
import { loadEnv } from '../core/env';
import { hashPassword } from '../modules/auth/password';
import { Membership, Organization, Property, User } from '../modules/identity/models';
import { RatePlan, Unit, UnitBlock, UnitType } from '../modules/properties/models';
import { runAsSystem } from '../tenancy/context';
import { linkAccountsByEmail } from '../modules/employees/service';
import { asOrg } from '../modules/bookings/service';
import { seedBookings } from './seed-bookings';
import { seedEmployees } from './seed-employees';
import { seedExpenses } from './seed-expenses';
import { seedGuests } from './seed-guests';

type Feature = UnitFeature;

interface SeedUnit {
  name: string;
  floor: string;
  features?: Feature[];
}
interface SeedType {
  name: string;
  category: 'room' | 'suite' | 'villa' | 'apartment';
  occupancy: number;
  baseRate: number;
  bedrooms: number;
  bathrooms: number;
  maxChildren: number;
  beds: string;
  sizeM2: number;
  features: Feature[];
  mealPlan: 'room_only' | 'breakfast' | 'half_board' | 'full_board';
  units: SeedUnit[];
}
interface SeedProperty {
  name: string;
  slug: string;
  code: string;
  type: 'resort' | 'villa_compound' | 'hotel';
  location: string;
  city: string;
  street: string;
  phone: string;
  legalName: string;
  trn: string;
  checkInTime: string;
  checkOutTime: string;
  types: SeedType[];
}

const range = (prefix: string, from: number, to: number, floor: (n: number) => string, pad = 2): SeedUnit[] =>
  Array.from({ length: to - from + 1 }, (_, i) => ({ name: `${prefix}${String(from + i).padStart(pad, '0')}`, floor: floor(from + i) }));

const SEED_PROPERTIES: SeedProperty[] = [
  {
    name: 'Saadiyat Beach Villas',
    slug: 'saadiyat',
    code: 'SBV',
    type: 'villa_compound',
    location: 'Saadiyat Island, Abu Dhabi',
    city: 'Abu Dhabi',
    street: '12 Jacques Chirac Street',
    phone: '+971 2 555 0100',
    legalName: 'Saadiyat Beach Villas Hospitality LLC',
    trn: '100000000000003',
    checkInTime: '15:00',
    checkOutTime: '12:00',
    types: [
      {
        name: 'Beach Villa 2BR',
        category: 'villa',
        occupancy: 4,
        baseRate: 280000,
        bedrooms: 2,
        bathrooms: 2.5,
        maxChildren: 2,
        beds: '2 king',
        sizeM2: 180,
        features: ['private_pool', 'sea_view', 'kitchen', 'bbq', 'beach_access', 'terrace', 'wifi', 'air_conditioning'],
        mealPlan: 'breakfast',
        units: range('BV-', 1, 4, () => 'Beach row'),
      },
      {
        name: 'Pool Villa 3BR',
        category: 'villa',
        occupancy: 6,
        baseRate: 420000,
        bedrooms: 3,
        bathrooms: 3.5,
        maxChildren: 3,
        beds: '2 king, 1 twin',
        sizeM2: 260,
        features: ['private_pool', 'garden_view', 'kitchen', 'bbq', 'living_room', 'jacuzzi', 'washer', 'wifi', 'air_conditioning'],
        mealPlan: 'breakfast',
        units: range('PV-', 1, 3, () => 'Garden row'),
      },
      {
        name: 'Garden Suite',
        category: 'suite',
        occupancy: 2,
        baseRate: 150000,
        bedrooms: 1,
        bathrooms: 1,
        maxChildren: 1,
        beds: '1 king',
        sizeM2: 64,
        features: ['garden_view', 'balcony', 'bathtub', 'minibar', 'coffee_machine', 'wifi', 'air_conditioning'],
        mealPlan: 'room_only',
        units: range('GS-', 1, 4, (n) => (n <= 2 ? 'Ground floor' : 'First floor')),
      },
    ],
  },
  {
    name: 'Yas Marina Resort',
    slug: 'yas',
    code: 'YMR',
    type: 'resort',
    location: 'Yas Island, Abu Dhabi',
    city: 'Abu Dhabi',
    street: '5 Yas Drive',
    phone: '+971 2 555 0200',
    legalName: 'Yas Resort Hospitality LLC',
    trn: '100000000000011',
    checkInTime: '14:00',
    checkOutTime: '11:00',
    types: [
      {
        name: 'Deluxe Room',
        category: 'room',
        occupancy: 2,
        baseRate: 90000,
        bedrooms: 1,
        bathrooms: 1,
        maxChildren: 1,
        beds: '1 king or 2 twin',
        sizeM2: 34,
        features: ['pool_view', 'balcony', 'workspace', 'minibar', 'smart_tv', 'wifi', 'air_conditioning'],
        mealPlan: 'breakfast',
        units: range('', 101, 112, () => 'Floor 1', 3),
      },
      {
        name: 'Marina Suite',
        category: 'suite',
        occupancy: 3,
        baseRate: 210000,
        bedrooms: 1,
        bathrooms: 1.5,
        maxChildren: 1,
        beds: '1 king, 1 sofa bed',
        sizeM2: 68,
        features: ['sea_view', 'living_room', 'bathtub', 'balcony', 'coffee_machine', 'minibar', 'smart_tv', 'wifi', 'air_conditioning'],
        mealPlan: 'half_board',
        units: range('', 201, 204, () => 'Floor 2', 3),
      },
      {
        name: 'Marina Villa 2BR',
        category: 'villa',
        occupancy: 4,
        baseRate: 340000,
        bedrooms: 2,
        bathrooms: 2,
        maxChildren: 2,
        beds: '1 king, 2 twin',
        sizeM2: 150,
        features: ['private_pool', 'sea_view', 'kitchen', 'terrace', 'living_room', 'washer', 'wifi', 'air_conditioning'],
        mealPlan: 'breakfast',
        units: range('MV-', 1, 2, () => 'Marina front'),
      },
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
        property = await Property.create({
          orgId,
          name: def.name,
          slug: def.slug,
          ...details,
          address: { line1: def.street, city: def.city },
          contact: { phone: def.phone, email: `stay@${def.slug}.example.com` },
          // Made-up legal details, so the demo can issue invoices.
          taxProfile: { vatRegistered: true, trn: def.trn },
          invoiceSettings: { legalName: def.legalName, footerNote: 'Thank you for staying with us.', bankDetails: 'Example Bank, account name as above, IBAN AE00 0000 0000 0000 0000 000' },
        });
      } else if (!property.code) {
        await Property.updateOne({ _id: property._id }, { $set: details });
      }
      // The first seed called this type just "Beach Villa".
      if (def.slug === 'saadiyat') {
        await UnitType.updateOne({ orgId, propertyId: property._id, name: 'Beach Villa' }, { $set: { name: 'Beach Villa 2BR' } });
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
        for (const u of t.units) {
          const details = {
            category: t.category,
            bedrooms: t.bedrooms,
            bathrooms: t.bathrooms,
            maxAdults: t.occupancy,
            maxChildren: t.maxChildren,
            beds: t.beds,
            floor: u.floor,
            sizeM2: t.sizeM2,
            features: u.features ?? t.features,
          };
          const existing = await Unit.findOne({ orgId, propertyId: property._id, name: u.name });
          if (!existing) {
            await Unit.create({ orgId, propertyId: property._id, unitTypeId: type._id, name: u.name, ...details });
          } else if (!existing.floor && existing.features.length === 0) {
            // Older seed rows only had a name: fill in the details, but never overwrite anything a person edited.
            await Unit.updateOne({ _id: existing._id }, { $set: { unitTypeId: type._id, ...details } });
          }
        }
        if (!(await RatePlan.exists({ orgId, propertyId: property._id, unitTypeId: type._id }))) {
          await RatePlan.create({
            orgId,
            propertyId: property._id,
            name: 'Standard rate',
            unitTypeId: type._id,
            baseRate: t.baseRate,
            weekendRate: Math.round((t.baseRate * 1.25) / 5000) * 5000,
            weekendDays: [5, 6],
            seasonalOverrides: [
              { name: 'Winter season', from: '2026-12-15', to: '2027-01-05', rate: Math.round((t.baseRate * 1.5) / 5000) * 5000, weekendRate: null },
              { name: 'Summer low season', from: '2027-06-15', to: '2027-09-10', rate: Math.round((t.baseRate * 0.75) / 5000) * 5000, weekendRate: null },
            ],
            minStay: t.category === 'villa' ? 2 : 1,
            maxStay: 30,
            extraAdult: t.category === 'villa' ? 30000 : 15000,
            extraChild: t.category === 'villa' ? 15000 : 8000,
            mealPlan: t.mealPlan,
            cancellation: { policy: 'moderate', freeUntilDays: 3, penaltyNights: 1 },
            active: true,
          });
        }
      }
      // One unit out of order, so the status and calendar have something to show.
      if (def.slug === 'saadiyat' && !(await UnitBlock.exists({ orgId, propertyId: property._id }))) {
        const villa = await Unit.findOne({ orgId, propertyId: property._id, name: 'BV-04' });
        if (villa) {
          await UnitBlock.create({ orgId, propertyId: property._id, unitId: villa._id, from: '2026-12-20', to: '2027-01-10', reason: 'Pool pump replacement' });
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
  const guests = await runAsSystem(() => seedGuests(org._id as Types.ObjectId));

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

  const bookings = await seedBookings(org._id as Types.ObjectId, user._id as Types.ObjectId);
  const expenses = await seedExpenses(org._id as Types.ObjectId, user._id as Types.ObjectId);
  const employees = await seedEmployees(org._id as Types.ObjectId);

  const linked = await asOrg(org._id as Types.ObjectId, linkAccountsByEmail);

  console.log('\nDemo data ready');
  console.log(`  Organization : ${org.name}`);
  console.log(`  Properties   : ${SEED_PROPERTIES.map((p) => p.name).join(', ')}`);
  console.log(`  Guests       : ${guests > 0 ? `${guests} added` : 'already there'}`);
  console.log(`  Bookings     : ${bookings > 0 ? `${bookings} added` : 'already there'}`);
  console.log(`  Expenses     : ${expenses > 0 ? `${expenses} added` : 'already there'}`);
  console.log(`  Employees    : ${employees > 0 ? `${employees} added` : 'already there'}`);
  if (linked > 0) console.log(`  Accounts     : ${linked} employees linked to the account they sign in with`);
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
