import { createClerkClient } from '@clerk/backend';
import { parsePublishableKey } from '@clerk/shared/keys';
import { env } from '$env/dynamic/private';
import { createHash } from 'node:crypto';
import { origin } from './config';

export const clerkKey = env.CLERK_PUBLISHABLE_KEY || '';
export const multi = !!(clerkKey || env.CLERK_SECRET_KEY);
export function loginConfig(page: boolean) {
  return page ? env.META_FACEBOOK_CONFIG_ID : env.META_CONFIG_ID;
}
export const canConnect = (page: boolean) =>
  !!(multi && env.META_APP_ID && loginConfig(page) && env.META_APP_SECRET && env.META_VERIFY_TOKEN);
export async function authenticate(request: Request) {
  const issuer = parsePublishableKey(clerkKey)?.frontendApi;
  if (!issuer || !env.CLERK_SECRET_KEY || !origin) throw new Error('Clerk is not configured.');
  const client = createClerkClient({
    publishableKey: clerkKey,
    secretKey: env.CLERK_SECRET_KEY
  });
  const state = await client.authenticateRequest(request, {
    authorizedParties: [origin],
    acceptsToken: 'session_token',
    jwtKey: env.CLERK_JWT_KEY?.replaceAll('\\n', '\n')
  });
  const auth = state.toAuth();
  const claims = auth?.sessionClaims;
  const tenant =
    auth?.userId && auth.sessionId && claims?.iss === 'https://' + issuer && claims.azp === origin
      ? createHash('sha256')
          .update(claims.iss + '/' + auth.userId)
          .digest('hex')
      : undefined;
  return { tenant, headers: state.headers, handshake: state.status === 'handshake' };
}
