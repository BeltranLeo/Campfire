import { MockNetworkProvider } from 'cashscript';

/**
 * The simulated network with an address history, which is where the service sees that a deposit got its first block.
 * Everything is in a block at once, unless a test sets `height` to 0 (still waiting) or `lost` (replaced by another
 * transaction).
 */
export class ChainProvider extends MockNetworkProvider {
  height = 900_000;
  lost = false;
  down = false;
  lookups = 0;

  async performRequest(method: string, ...params: unknown[]): Promise<unknown> {
    if (method !== 'blockchain.address.get_history') throw new Error(`unexpected ${method}`);
    this.lookups++;
    if (this.down) throw new Error('indexer unreachable');
    if (this.lost) return [];
    return (await this.getUtxos(String(params[0]))).map((u) => ({ tx_hash: u.txid, height: this.height }));
  }
}
