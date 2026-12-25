import {
  BarChart3,
  BedDouble,
  CalendarDays,
  ClipboardList,
  ConciergeBell,
  ContactRound,
  CreditCard,
  LayoutDashboard,
  Settings,
  Tag,
  Users,
  Wallet,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

export const NAV_SLUGS = [
  'dashboard',
  'calendar',
  'bookings',
  'front-desk',
  'guests',
  'units',
  'rates',
  'billing',
  'expenses',
  'employees',
  'reports',
  'settings',
] as const;
export type NavSlug = (typeof NAV_SLUGS)[number];

export type NavGroup = 'operations' | 'guests' | 'finance' | 'people' | 'insights';

export interface NavItem {
  slug: NavSlug;
  icon: LucideIcon;
  group: NavGroup | 'system';
  /** Second key of the `G then …` chord. */
  chord: string;
  /** Step of the build plan that replaces the placeholder page. */
  step: number;
}

export const navItems: NavItem[] = [
  { slug: 'dashboard', icon: LayoutDashboard, group: 'operations', chord: 'd', step: 13 },
  { slug: 'calendar', icon: CalendarDays, group: 'operations', chord: 'c', step: 10 },
  { slug: 'bookings', icon: ClipboardList, group: 'operations', chord: 'b', step: 9 },
  { slug: 'front-desk', icon: ConciergeBell, group: 'operations', chord: 'f', step: 11 },
  { slug: 'guests', icon: Users, group: 'guests', chord: 'g', step: 8 },
  { slug: 'units', icon: BedDouble, group: 'guests', chord: 'u', step: 7 },
  { slug: 'rates', icon: Tag, group: 'guests', chord: 't', step: 7 },
  { slug: 'billing', icon: CreditCard, group: 'finance', chord: 'i', step: 12 },
  { slug: 'expenses', icon: Wallet, group: 'finance', chord: 'e', step: 14 },
  { slug: 'employees', icon: ContactRound, group: 'people', chord: 'm', step: 15 },
  { slug: 'reports', icon: BarChart3, group: 'insights', chord: 'r', step: 16 },
  { slug: 'settings', icon: Settings, group: 'system', chord: 's', step: 17 },
];

export const navGroups: NavGroup[] = ['operations', 'guests', 'finance', 'people', 'insights'];

export const primaryMobileSlugs: NavSlug[] = ['dashboard', 'calendar', 'bookings', 'front-desk'];


export function findNavItem(slug: string | undefined): NavItem | undefined {
  return navItems.find((i) => i.slug === slug);
}
