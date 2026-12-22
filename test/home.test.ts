import { deriveHdPath, deriveHdPrivateNodeFromSeed, deriveHdPublicNode, encodeHdPublicKey, sha256, utf8ToBin } from '@bitauth/libauth';
import { describe, expect, it } from 'vitest';
import { freshReceiveAddress, type WalletScan } from '../src/web/coins.js';
import { derivePayoutPkhFromXpub, pkhToCashAddress } from '../src/protocol/keys.js';

describe('the receive address shown on Home', () => {
  const seed = new Uint8Array(64);
  seed.set(sha256.hash(utf8ToBin('home')), 0);
  const node = deriveHdPath(deriveHdPrivateNodeFromSeed(seed), "m/44'/145'/0'/0");
  if (typeof node === 'string') throw new Error(node);
  const xpub = encodeHdPublicKey({ network: 'mainnet', node: deriveHdPublicNode(node) }).hdPublicKey;
  const scan = (lastUsed: number, firstUnused: number): WalletScan => ({ coins: [], paths: [{ name: 'receive', scanned: 30, lastUsed, firstUnused }], noChangePath: false });

  it('is the first unused one the scan found, not the one after the last used', () => {
    expect(freshReceiveAddress(scan(-1, 1), xpub)).toBe(pkhToCashAddress(derivePayoutPkhFromXpub(xpub, 1)));
    expect(freshReceiveAddress(scan(40, 5), xpub)).toBe(pkhToCashAddress(derivePayoutPkhFromXpub(xpub, 5)));
  });

  it('is not shown before the network has been read', () => {
    expect(freshReceiveAddress(null, xpub)).toBeNull();
  });
});
