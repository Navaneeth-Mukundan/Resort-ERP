import type { Types } from 'mongoose';
import { normalizeIdNumber } from '@resort/shared';
import { Guest } from '../modules/guests/models';

/** [title, first, last, nationality, calling code, flags] */
type Row = [string, string, string, string, string, string?];

// Flags: v = VIP, r = repeat guest (stays), b = blacklisted, c = company, d = duplicate of the guest above, x = ID expired, s = ID expires soon, m = marketing consent
const ROWS: Row[] = [
  ['mr', 'Khalid', 'Al Mansoori', 'AE', '971', 'vrcm'],
  ['mrs', 'Mariam', 'Al Hashimi', 'AE', '971', 'vm'],
  ['sheikha', 'Noura', 'Al Nuaimi', 'AE', '971', 'v'],
  ['mr', 'Rashid', 'Al Falasi', 'AE', '971', 'rm'],
  ['mr', 'James', 'Whitfield', 'GB', '44', 'rcm'],
  ['mrs', 'Charlotte', 'Hargreaves', 'GB', '44', 'm'],
  ['ms', 'Priya', 'Nair', 'IN', '91', 'rm'],
  ['mr', 'Arjun', 'Mehta', 'IN', '91', 'c'],
  ['mrs', 'Sunita', 'Reddy', 'IN', '91', 's'],
  ['mr', 'Imran', 'Qureshi', 'PK', '92', 'r'],
  ['ms', 'Ayesha', 'Siddiqui', 'PK', '92', 'm'],
  ['mr', 'Faisal', 'Al Otaibi', 'SA', '966', 'v'],
  ['mrs', 'Huda', 'Al Qahtani', 'SA', '966', ''],
  ['mr', 'Omar', 'Hassan', 'EG', '20', 'r'],
  ['ms', 'Layla', 'Haddad', 'LB', '961', 'm'],
  ['dr', 'Samir', 'Khoury', 'JO', '962', 'c'],
  ['mr', 'Michael', 'Anderson', 'US', '1', 'rm'],
  ['ms', 'Emily', 'Carter', 'US', '1', 'm'],
  ['mr', 'Lukas', 'Schneider', 'DE', '49', 'r'],
  ['mrs', 'Annika', 'Vogel', 'DE', '49', ''],
  ['mr', 'Julien', 'Moreau', 'FR', '33', 'm'],
  ['ms', 'Camille', 'Laurent', 'FR', '33', 'x'],
  ['mr', 'Dmitri', 'Volkov', 'RU', '7', 'v'],
  ['mrs', 'Elena', 'Petrova', 'RU', '7', 'rm'],
  ['mr', 'Wei', 'Zhang', 'CN', '86', 'c'],
  ['ms', 'Mei', 'Lin', 'CN', '86', ''],
  ['ms', 'Maria', 'Santos', 'PH', '63', 'r'],
  ['mr', 'Marco', 'Rossi', 'IT', '39', 'm'],
  ['mr', 'Daan', 'de Vries', 'NL', '31', 'm'],
  ['mrs', 'Ingrid', 'Lindqvist', 'SE', '46', ''],
  ['mr', 'Ryan', "O'Connor", 'CA', '1', 'm'],
  ['ms', 'Olivia', 'Bennett', 'AU', '61', 'r'],
  ['mr', 'Thabo', 'Nkosi', 'ZA', '27', ''],
  ['mr', 'Reza', 'Karimi', 'IR', '98', 'b'],
  ['mr', 'Yusuf', 'Al Sabah', 'KW', '965', 'v'],
  ['mrs', 'Aisha', 'Al Thani', 'QA', '974', ''],
  ['ms', 'Elif', 'Yilmaz', 'TR', '90', 'm'],
  ['mr', 'Anton', 'Brandt', 'DE', '49', 'b'],
  // Deliberate duplicates: same phone or the same ID number as an earlier guest, so merging can be tried.
  ['ms', 'Priya', 'Nair-Menon', 'IN', '91', 'd'],
  ['mr', 'Khalid', 'Mansoori', 'AE', '971', 'd'],
];

const TAGS: Record<string, string[]> = {
  v: ['vip'],
  r: ['returning'],
  c: ['corporate'],
};
const PREFERENCES = [
  'Late check-out, high floor',
  'Quiet unit away from the pool',
  'Extra pillows and a baby cot',
  'Vegetarian breakfast',
  'Airport pick-up on arrival',
  'Sea view if available',
  'Feather-free bedding (allergy)',
  'Early check-in when possible',
  '',
  '',
];
const NOTES = ['Celebrates anniversary in March', 'Travels with two children', 'Prefers WhatsApp over calls', 'Pays by card at check-in', '', '', ''];
const COMPANIES = ['Gulf Bridge Consulting', 'Mubadala Partners', 'Skyline Logistics', 'Northwind Travel'];
const EXTRA_TAGS = ['honeymoon', 'family', 'diving', 'golf', 'long-stay'];

const pad = (n: number, len = 2) => String(n).padStart(len, '0');
const isoDay = (offsetDays: number): string => {
  const d = new Date(Date.UTC(2026, 11, 25) + offsetDays * 86_400_000);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
};

/** 40 realistic guests across nationalities. Runs once: skipped when the organization already has guests. */
export async function seedGuests(orgId: Types.ObjectId): Promise<number> {
  if (await Guest.exists({ orgId })) return 0;
  const docs = ROWS.map(([title, firstName, lastName, nationality, code, flags = ''], i) => {
    const local = String(500000000 + (((i + 3) * 7919003) % 99999999));
    const emirati = nationality === 'AE';
    const idNumber = emirati ? `784-${1970 + (i % 30)}-${pad(1000000 + i * 3917, 7)}-${i % 10}` : `${'ABCDEFGHJKLMNPRSTUVWXYZ'[i % 23]}${pad(1000000 + i * 7919, 7)}`;
    const expiry = flags.includes('x') ? isoDay(-45) : flags.includes('s') ? isoDay(38) : isoDay(180 + i * 37);
    const repeat = flags.includes('r');
    const stayCount = repeat ? 2 + (i % 5) : flags.includes('b') ? 1 : i % 3 === 0 ? 1 : 0;
    const tags = [...(flags.split('').flatMap((f) => TAGS[f] ?? [])), ...(i % 7 === 0 ? [EXTRA_TAGS[i % EXTRA_TAGS.length]!] : [])];
    const phone = `+${code}${local}`.slice(0, 14);
    return {
      orgId,
      title,
      firstName,
      lastName,
      nationality,
      idType: emirati ? 'emirates_id' : 'passport',
      idNumber,
      idNumberKey: normalizeIdNumber(idNumber),
      idExpiry: expiry,
      dateOfBirth: `${1960 + ((i * 7) % 40)}-${pad(1 + (i % 12))}-${pad(1 + ((i * 3) % 28))}`,
      phone,
      email: `${firstName}.${lastName}`.toLowerCase().replace(/[^a-z.]/g, '') + '@example.com',
      address: '',
      company: flags.includes('c') ? COMPANIES[i % COMPANIES.length]! : '',
      vip: flags.includes('v'),
      tags: [...new Set(tags)],
      preferences: PREFERENCES[i % PREFERENCES.length]!,
      notes: NOTES[i % NOTES.length]!,
      marketingConsent: flags.includes('m'),
      blacklisted: flags.includes('b'),
      blacklistReason: flags.includes('b') ? (firstName === 'Reza' ? 'Left without paying the outstanding balance' : 'Damaged furniture and refused to cover the cost') : '',
      blacklistedAt: flags.includes('b') ? new Date('2026-09-14T10:00:00Z') : null,
      stayCount,
      totalSpend: stayCount * (350_000 + (i % 6) * 120_000),
    };
  });
  // The duplicate pairs: Priya Nair-Menon shares a phone number with Priya Nair, Khalid Mansoori shares the ID number and email of Khalid Al Mansoori.
  const priyaIndex = ROWS.findIndex((r) => r[1] === 'Priya' && r[2] === 'Nair');
  docs[ROWS.length - 2]!.phone = docs[priyaIndex]!.phone;
  docs[ROWS.length - 1]!.idNumber = docs[0]!.idNumber;
  docs[ROWS.length - 1]!.idNumberKey = docs[0]!.idNumberKey;
  docs[ROWS.length - 1]!.email = docs[0]!.email;
  await Guest.insertMany(docs);
  return docs.length;
}
