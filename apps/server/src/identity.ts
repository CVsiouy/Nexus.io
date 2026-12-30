import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import type { Provider } from './accounts.js';

/**
 * Checking that somebody is who they say they are.
 *
 * Google (or CrazyGames) gives the player's browser a signed note: "this is
 * user 123, for the website BaseWar". Anyone can write such a note, but only
 * they can sign it. We check the signature against their published keys, that
 * it was written for US and not another site, and that it hasn't expired.
 */
interface Issuer { audience?: string; keys: JWTVerifyGetKey; issuer?: string[] }
export type Issuers = Partial<Record<Provider, Issuer>>;

export function issuersFrom(googleClientId: string, crazyGamesId: string): Issuers {
  const out: Issuers = {};
  if (googleClientId) out.google = {
    audience: googleClientId, issuer: ['https://accounts.google.com', 'accounts.google.com'],
    keys: createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs')),
  };
  if (crazyGamesId) out.crazygames = {
    audience: crazyGamesId, keys: createRemoteJWKSet(new URL('https://userportal.crazygames.com/.well-known/jwks.json')),
  };
  return out;
}

/** The person's permanent number with that provider. Throws if anything is off. */
export async function whoIs(issuers: Issuers, provider: Provider, credential: string): Promise<string> {
  const from = Object.hasOwn(issuers, provider) ? issuers[provider] : undefined;
  if (!from) throw new Error('unknown provider');
  const base = { algorithms: ['RS256'], requiredClaims: ['exp', 'iat'], clockTolerance: 60 };
  if (provider === 'google') {
    const { payload } = await jwtVerify(credential, from.keys, { ...base, audience: from.audience, issuer: from.issuer });
    if (!payload.sub || payload.sub.length > 255) throw new Error('no user');
    return payload.sub;
  }
  const { payload } = await jwtVerify(credential, from.keys, base);
  if (String(payload.gameId) !== from.audience) throw new Error('written for another game');
  if (typeof payload.userId !== 'string' || !payload.userId || payload.userId.length > 255) throw new Error('no user');
  return payload.userId;
}
