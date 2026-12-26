import { z } from 'zod';
import { roleRefSchema } from './roles';
import type { Permission } from './permissions';
import type { RoleRef } from './roles';

export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 128;
export const LOCALES = ['en', 'ar'] as const;
export const THEMES = ['light', 'dark'] as const;
export const DENSITIES = ['comfortable', 'compact'] as const;

/** Messages here are developer-facing; the web maps `code` + field to translated text. */
export const passwordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `Use at least ${PASSWORD_MIN_LENGTH} characters`)
  .max(PASSWORD_MAX_LENGTH, 'Password is too long')
  .refine((v) => /[a-z]/i.test(v) && /\d/.test(v), 'Use letters and at least one number');

export const emailSchema = z.string().trim().toLowerCase().email('Enter a valid email').max(254);

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(PASSWORD_MAX_LENGTH),
  /** Keep the session for 30 days instead of 24 hours. */
  remember: z.boolean().default(false),
});
export type LoginInput = z.input<typeof loginSchema>;

export const forgotPasswordSchema = z.object({ email: emailSchema });
export const resetPasswordSchema = z.object({ token: z.string().min(20).max(200), password: passwordSchema });
export const acceptInviteSchema = z.object({
  token: z.string().min(20).max(200),
  /** Required for a brand-new account. */
  name: z.string().trim().min(1).max(100).optional(),
  password: passwordSchema.optional(),
});
export const createInviteSchema = z.object({
  email: emailSchema,
  role: roleRefSchema,
  propertyId: z.string().regex(/^[0-9a-f]{24}$/).optional(),
  /** Links this employee to the account when the invitation is accepted. */
  employeeId: z.string().regex(/^[0-9a-f]{24}$/).optional(),
});
export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(PASSWORD_MAX_LENGTH),
  newPassword: passwordSchema,
});
export const updateProfileSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    phone: z.string().trim().max(30).nullable(),
    locale: z.enum(LOCALES),
    theme: z.enum(THEMES),
    density: z.enum(DENSITIES),
  })
  .partial();

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  avatarUrl: string | null;
  locale: (typeof LOCALES)[number];
  theme: (typeof THEMES)[number];
  density: (typeof DENSITIES)[number];
}

export interface SessionOrg {
  id: string;
  name: string;
}

export interface SessionProperty {
  id: string;
  slug: string;
  name: string;
  /** City or area, for the switcher and picker. */
  location: string;
  /** Only `active` properties are switchable; drafts are finished from /properties. */
  status: 'draft' | 'active' | 'archived';
}

/** What `/auth/login`, `/auth/refresh` and `GET /me` tell the web app. */
export interface SessionInfo {
  user: SessionUser;
  org: SessionOrg;
  /** Highest-ranked role the user holds in this org (for display). `roleName` is set for a custom role. */
  role: RoleRef;
  roleName: string | null;
  /** Every permission the user holds somewhere in this org. */
  permissions: Permission[];
  /** Properties the user can open (all of them for an org-wide role). */
  properties: SessionProperty[];
}

export interface AuthTokens {
  accessToken: string;
  /** Seconds until the access token expires. */
  expiresIn: number;
}

export type LoginResult = AuthTokens & SessionInfo;

export interface InvitePreview {
  email: string;
  orgName: string;
  role: RoleRef;
  roleName: string | null;
  /** True when the email already has an account (no password needed). */
  existingUser: boolean;
}

export interface InviteRecord {
  id: string;
  email: string;
  role: RoleRef;
  roleName: string | null;
  propertyId: string | null;
  status: 'pending' | 'accepted' | 'revoked';
  expiresAt: string;
  createdAt: string;
}
export type UpdateProfileInput = z.input<typeof updateProfileSchema>;
