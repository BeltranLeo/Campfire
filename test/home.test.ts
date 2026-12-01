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
  const scan = (lastUsed: number): WalletScan => ({ coins: [], paths: [{ name: 'receive', scanned: 30, lastUsed }], noChangePath: false });

  it('is the address after the last one the wallet used', () => {
    expect(freshReceiveAddress(scan(-1), xpub)).toBe(pkhToCashAddress(derivePayoutPkhFromXpub(xpub, 0)));
    expect(freshReceiveAddress(scan(4), xpub)).toBe(pkhToCashAddress(derivePayoutPkhFromXpub(xpub, 5)));
  });

  it('is not shown before the network has been read', () => {
    expect(freshReceiveAddress(null, xpub)).toBeNull();
  });
});
