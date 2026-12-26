import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Who is asking, for the whole life of one request. Every tenant-scoped query and write reads it,
 * so no handler can forget to filter by organization.
 */
export interface TenantContext {
  /** Organization of the caller. `null` only in system mode. */
  orgId: string | null;
  userId: string | null;
  /** Properties the caller may touch for this operation. `null` means every property of the org. */
  allowedPropertyIds: string[] | null;
  /** System mode: no organization scope. Only for auth lookups, jobs and signed-link downloads. */
  system: boolean;
}

export class TenantContextError extends Error {
  constructor() {
    super('Tenant-scoped data was used outside a request context (use runWithTenant or runAsSystem)');
    this.name = 'TenantContextError';
  }
}

export class TenantViolationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TenantViolationError';
  }
}

const storage = new AsyncLocalStorage<TenantContext>();

/**
 * Mongoose queries are lazy: they only run (and read the context) when `then` is called. If a lazy query
 * were returned out of `run` and awaited later, it would execute without a context. So thenables are
 * started here, inside the context.
 */
function inside<T>(ctx: TenantContext, fn: () => T): T {
  return storage.run(ctx, () => {
    const result = fn();
    if (result && typeof (result as { then?: unknown }).then === 'function') {
      return new Promise((resolve, reject) => {
        (result as unknown as PromiseLike<unknown>).then(resolve, reject);
      }) as T;
    }
    return result;
  });
}

export function runWithTenant<T>(ctx: Omit<TenantContext, 'system'>, fn: () => T): T {
  return inside({ ...ctx, system: false }, fn);
}

export function runAsSystem<T>(fn: () => T): T {
  return inside({ orgId: null, userId: null, allowedPropertyIds: null, system: true }, fn);
}

/** For callback-style hooks: everything `next` starts sees the context. */
export const enterTenant = (ctx: Omit<TenantContext, 'system'>, next: () => void): void => storage.run({ ...ctx, system: false }, next);

export function currentTenant(): TenantContext | undefined {
  return storage.getStore();
}

/** Context for a request, or a loud failure: tenant data must never be read without one. */
export function requireTenant(): TenantContext {
  const ctx = storage.getStore();
  if (!ctx) throw new TenantContextError();
  return ctx;
}

/** Context of a signed-in caller (not system mode), with the org id narrowed. */
export function requireOrgContext(): TenantContext & { orgId: string } {
  const ctx = requireTenant();
  if (ctx.system || ctx.orgId === null) throw new TenantContextError();
  return ctx as TenantContext & { orgId: string };
}

export { storage as tenantStorage };
