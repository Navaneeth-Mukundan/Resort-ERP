import { SignJWT, jwtVerify } from 'jose';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { unauthenticated } from '../core/errors';

const ISSUER = 'resort-os';
const AUDIENCE = 'resort-os-api';
export const ACCESS_TOKEN_TTL = '15m';

export interface AccessClaims {
  userId: string;
  orgId: string;
}

export interface Tokens {
  signAccessToken(claims: AccessClaims): Promise<string>;
  verifyAccessToken(token: string): Promise<AccessClaims>;
  /** HMAC for signed links, derived from the same secret with a purpose label. */
  sign(purpose: string, payload: string): string;
  verifySignature(purpose: string, payload: string, signature: string): boolean;
}

export function createTokens(secret: string | undefined): Tokens {
  if (!secret || secret.length < 32) {
    throw new Error('JWT_SECRET is required and must be at least 32 characters');
  }
  const key = new TextEncoder().encode(secret);

  const sign = (purpose: string, payload: string): string =>
    createHmac('sha256', secret).update(`${purpose}:${payload}`).digest('base64url');

  return {
    async signAccessToken({ userId, orgId }) {
      return new SignJWT({ org: orgId })
        .setProtectedHeader({ alg: 'HS256' })
        .setSubject(userId)
        .setIssuer(ISSUER)
        .setAudience(AUDIENCE)
        .setIssuedAt()
        .setExpirationTime(ACCESS_TOKEN_TTL)
        .sign(key);
    },
    async verifyAccessToken(token) {
      try {
        const { payload } = await jwtVerify(token, key, {
          issuer: ISSUER,
          audience: AUDIENCE,
          algorithms: ['HS256'],
        });
        if (typeof payload.sub !== 'string' || typeof payload.org !== 'string') throw new Error('claims');
        return { userId: payload.sub, orgId: payload.org };
      } catch {
        throw unauthenticated('Your session is not valid. Sign in again');
      }
    },
    sign,
    verifySignature(purpose, payload, signature) {
      const expected = Buffer.from(sign(purpose, payload));
      const given = Buffer.from(signature);
      return expected.length === given.length && timingSafeEqual(expected, given);
    },
  };
}
