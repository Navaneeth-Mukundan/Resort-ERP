import type { ComponentType } from 'react';
import { Bell, CalendarCheck, Clock, ConciergeBell, ContactRound, CreditCard, FileSpreadsheet, Home, Images, Percent, Plug, ReceiptText, ScrollText, Tags, UsersRound, Utensils } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { Permission } from '@resort/shared';
import { DataSettings, canSeeData } from './data-settings';
import { EmployeeSettings } from './employee-settings';
import { ExpenseCategorySettings } from './expense-category-settings';
import { FrontDeskSettings } from './front-desk-settings';
import { IntegrationSettings } from './integration-settings';
import { InvoiceSettings } from './invoice-settings';
import { NotificationSettings } from './notification-settings';
import { BookingSourceSettings, MealPlanSettings, PaymentMethodSettings } from './option-settings';
import { DetailsSettings, HoursSettings, PhotoSettings, PolicySettings } from './property-settings';
import { TaxesPage } from './taxes-page';
import { TeamSettings } from './team-settings';

export const SECTION_GROUPS = ['property', 'money', 'bookings', 'team', 'system'] as const;
type Can = (permission: Permission) => boolean;

export interface Section {
  /** Last part of the address; also the key of its name in the messages. */
  path: string;
  group: (typeof SECTION_GROUPS)[number];
  icon: LucideIcon;
  allowed: (can: Can) => boolean;
  Component: ComponentType;
}

const settings = (can: Can) => can('settings.view');

/** The order here is the order of the list. */
export const SECTIONS: Section[] = [
  { path: 'details', group: 'property', icon: Home, allowed: settings, Component: DetailsSettings },
  { path: 'photos', group: 'property', icon: Images, allowed: settings, Component: PhotoSettings },
  { path: 'hours', group: 'property', icon: Clock, allowed: settings, Component: HoursSettings },
  { path: 'policies', group: 'property', icon: ScrollText, allowed: settings, Component: PolicySettings },
  { path: 'taxes', group: 'money', icon: Percent, allowed: settings, Component: TaxesPage },
  { path: 'invoices', group: 'money', icon: ReceiptText, allowed: settings, Component: InvoiceSettings },
  { path: 'payment-methods', group: 'money', icon: CreditCard, allowed: settings, Component: PaymentMethodSettings },
  { path: 'expense-categories', group: 'money', icon: Tags, allowed: (can) => can('expenses.view'), Component: ExpenseCategorySettings },
  { path: 'front-desk', group: 'bookings', icon: ConciergeBell, allowed: settings, Component: FrontDeskSettings },
  { path: 'meal-plans', group: 'bookings', icon: Utensils, allowed: settings, Component: MealPlanSettings },
  { path: 'booking-sources', group: 'bookings', icon: CalendarCheck, allowed: settings, Component: BookingSourceSettings },
  { path: 'users', group: 'team', icon: UsersRound, allowed: (can) => can('users.view'), Component: TeamSettings },
  { path: 'employees', group: 'team', icon: ContactRound, allowed: (can) => can('employees.view'), Component: EmployeeSettings },
  { path: 'notifications', group: 'system', icon: Bell, allowed: () => true, Component: NotificationSettings },
  { path: 'data', group: 'system', icon: FileSpreadsheet, allowed: canSeeData, Component: DataSettings },
  { path: 'integrations', group: 'system', icon: Plug, allowed: settings, Component: IntegrationSettings },
];
