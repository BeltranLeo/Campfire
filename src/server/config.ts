// Builds the Campfire API from environment variables. Fails closed: without real service keys
// (and, on Vercel, without a database) the service refuses to start instead of using defaults.

import { secp256k1 } from '@bitauth/libauth';
import { ElectrumNetworkProvider, type NetworkProvider } from 'cashscript';
import { askNodes, toBytes } from '../protocol/index.js';
import { SponsorWallet, deriveSponsorWallet } from './sponsor.js';
import { createApiHandler } from './http.js';
import { LivePriceFeed, OracleService, type PriceFeedProvider } from './oracle.js';
import { createPgStorage } from './postgres.js';
import { PushNotifier, WebPushSender } from './push.js';
import { CampfireService } from './service.js';
import { MemoryStorage, type StorageAdapter } from './storage.js';

export class ConfigError extends Error {}

export const MIN_ADMIN_TOKEN_LENGTH = 32;

export type CampfireEnv = Record<string, string | undefined>;

export interface CampfireApp {
  handler: (req: Request) => Promise<Response>;
  service: CampfireService;
  storage: StorageAdapter;
  sponsor?: SponsorWallet;
}

// Error messages name the variable, never its value.
function readPrivateKey(env: CampfireEnv, name: string, errors: string[]): Uint8Array | undefined {
  const raw = env[name]?.trim();
  if (!raw) {
    errors.push(`${name} is not set`);
    return undefined;
  }
  if (!/^[0-9a-f]{64}$/i.test(raw)) {
    errors.push(`${name} must be 64 hexadecimal characters (32 bytes)`);
    return undefined;
  }
  const key = toBytes(raw, name);
  if (!secp256k1.validatePrivateKey(key)) {
    errors.push(`${name} is not a valid secp256k1 private key`);
    return undefined;
  }
  return key;
}

export async function createAppFromEnv(
  env: CampfireEnv,
  deps: {
    provider?: NetworkProvider;
    priceFeed?: PriceFeedProvider;
    createStorage?: (databaseUrl: string) => StorageAdapter;
  } = {},
): Promise<CampfireApp> {
  const errors: string[] = [];

  // There are no default keys: a default would be computable by anyone reading this public repository.
  const arbiterKey = readPrivateKey(env, 'ARBITER_PRIVATE_KEY', errors);
  const oracleKey = readPrivateKey(env, 'ORACLE_PRIVATE_KEY', errors);
  if (arbiterKey && oracleKey && arbiterKey.every((b, i) => b === oracleKey[i])) {
    errors.push('ARBITER_PRIVATE_KEY and ORACLE_PRIVATE_KEY must be different keys');
  }

  // The Neon integration on Vercel may name the connection string either way.
  const databaseUrl = env.DATABASE_URL?.trim() || env.POSTGRES_URL?.trim() || undefined;
  if (!databaseUrl && env.VERCEL) {
    errors.push('DATABASE_URL is required on Vercel: in-memory storage is lost between function instances');
  }

  // Set once the offer category exists (scripts/offer-genesis.ts); until then offers keep the 1,000-sat marker.
  const offerCategory = env.CAMPFIRE_OFFER_CATEGORY?.trim().toLowerCase() || undefined;
  if (offerCategory && !/^[0-9a-f]{64}$/.test(offerCategory)) {
    errors.push('CAMPFIRE_OFFER_CATEGORY must be a 64-character hexadecimal token category');
  }

  const adminToken = env.ADMIN_TOKEN?.trim() || undefined;
  if (adminToken && adminToken.length < MIN_ADMIN_TOKEN_LENGTH) {
    errors.push(`ADMIN_TOKEN must be at least ${MIN_ADMIN_TOKEN_LENGTH} characters`);
  }

  // The wallet that pays for publishing buy offers. Without it, buy offers cannot be published.
  let sponsorKeys: ReturnType<typeof deriveSponsorWallet> | undefined;
  const sponsorSeed = env.SPONSOR_WALLET_SEED?.trim();
  if (sponsorSeed) {
    if (!/^[0-9a-f]{32,128}$/i.test(sponsorSeed) || sponsorSeed.length % 2 !== 0) {
      errors.push('SPONSOR_WALLET_SEED must be 16 to 64 bytes in hexadecimal');
    } else {
      sponsorKeys = deriveSponsorWallet(sponsorSeed);
    }
  }

  // Web Push (src/server/push.ts): the key pair from `npx web-push generate-vapid-keys`, and a contact for the push
  // services (a mailto: or https: URL). All three or none: without them the app polls only while it is open.
  const vapidPublicKey = env.VAPID_PUBLIC_KEY?.trim() || undefined;
  const vapidPrivateKey = env.VAPID_PRIVATE_KEY?.trim() || undefined;
  const vapidSubject = env.VAPID_SUBJECT?.trim() || undefined;
  const vapidSet = [vapidPublicKey, vapidPrivateKey, vapidSubject].filter(Boolean).length;
  if (vapidSet > 0 && vapidSet < 3) {
    errors.push('VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT must be set together');
  } else if (vapidSet === 3) {
    if (!/^[A-Za-z0-9_-]{87}$/.test(vapidPublicKey!)) errors.push('VAPID_PUBLIC_KEY must be a P-256 public key in base64url');
    if (!/^[A-Za-z0-9_-]{43}$/.test(vapidPrivateKey!)) errors.push('VAPID_PRIVATE_KEY must be a P-256 private key in base64url');
    if (!/^(mailto:|https:\/\/)/.test(vapidSubject!)) errors.push('VAPID_SUBJECT must start with mailto: or https://');
  }

  if (errors.length > 0 || !arbiterKey || !oracleKey) {
    throw new ConfigError(`Campfire is not configured: ${errors.join('; ')}`);
  }

  const storage: StorageAdapter = databaseUrl
    ? (deps.createStorage ?? ((url) => createPgStorage(url).storage))(databaseUrl)
    : new MemoryStorage({ filePath: env.CAMPFIRE_STORAGE_FILE });
  const provider = deps.provider ?? new ElectrumNetworkProvider('mainnet');
  const oracle = new OracleService({ privateKey: oracleKey, feed: deps.priceFeed ?? new LivePriceFeed() });
  const notifier =
    vapidSet === 3
      ? new PushNotifier({
          storage,
          sender: new WebPushSender({ subject: vapidSubject!, publicKey: vapidPublicKey!, privateKey: vapidPrivateKey! }),
        })
      : undefined;
  const service = new CampfireService({
    storage,
    provider,
    oracle,
    arbiterPrivateKey: arbiterKey,
    offerCategory,
    notifier,
    askNodes: (txid) => askNodes(txid),
  });

  const sponsor = sponsorKeys
    ? new SponsorWallet({
        service,
        provider,
        wallet: sponsorKeys,
        withLock: storage.withLock ? (name, fn) => storage.withLock!(name, fn) : undefined,
      })
    : undefined;

  return {
    handler: createApiHandler({ service, oracle, sponsor, adminToken, pushPublicKey: notifier ? vapidPublicKey : undefined }),
    service,
    storage,
    sponsor,
  };
}
