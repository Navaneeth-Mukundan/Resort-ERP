import type { FastifyInstance } from 'fastify';
import type { SignedFileUrl } from '@resort/shared';

/** Short-lived signed download link for a file id the caller has already been allowed to see. */
export function signFileUrl(app: FastifyInstance, id: string): SignedFileUrl {
  const expires = Date.now() + app.env.FILE_URL_TTL_SECONDS * 1000;
  const signature = app.tokens.sign('file', `${id}.${expires}`);
  return {
    url: `${app.env.API_URL}/api/v1/files/${id}/download?expires=${expires}&signature=${signature}`,
    expiresAt: new Date(expires).toISOString(),
  };
}
