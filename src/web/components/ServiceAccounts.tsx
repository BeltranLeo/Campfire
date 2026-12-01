import type { ReactNode } from 'react';
import { apiGet, type AccountBalance, type AccountError, type ServiceAccounts as Accounts } from '../api';
import { useConfig } from '../config';
import { formatAmount, formatBch } from '../format';
import { usePoll } from '../hooks/usePoll';
import { Button } from './Button';
import { CopyButton } from './CopyButton';
import { HashLink } from './Provenance';
import { Notice, Skeleton } from './States';

// Invented copy: the design has no administration screen. The balances live in the arbiter console next to the
// fee rates because the admin token that opens it is the only administration credential the service has.
// Loaded once and on demand, not polled: each load is a lookup on mainnet.

const isError = (a: AccountBalance | AccountError): a is AccountError => 'error' in a;

/** Addresses and balances of the wallet that pays for buy offers and of the addresses the oracle and arbiter fees are paid to. */
export function ServiceAccounts({ token }: { token: string }) {
  const config = useConfig();
  const accounts = usePoll(() => apiGet<Accounts>('/api/admin/accounts', token), `accounts:${token}`);
  const pusd = (units: string | bigint) => formatAmount(units, { symbol: 'PUSD', decimals: config?.pusdDecimals ?? 2, isBch: false });

  if (!accounts.data) {
    return accounts.error ? (
      <Notice tone="danger" title="The balances could not be loaded">
        {accounts.error instanceof Error ? accounts.error.message : 'Campfire did not answer. Try again in a moment.'}
        <div className="s-actions">
          <Button onClick={accounts.reload}>Try again</Button>
        </div>
      </Notice>
    ) : (
      <Skeleton height={160} />
    );
  }

  const { sponsor, oracle, arbiter, bchUsd } = accounts.data;
  return (
    <div className="cf-stack">
      <div className="cf-row" data-between>
        <span className="cf-small cf-muted">
          {bchUsd ? `1 BCH = ${bchUsd} USD, from the oracle's price feed.` : "The oracle's price feed did not answer."}
        </span>
        <Button size="sm" variant="ghost" onClick={accounts.reload} disabled={accounts.loading}>
          {accounts.loading ? 'Loading…' : 'Refresh'}
        </Button>
      </div>

      {sponsor === null ? (
        <p className="cf-small cf-muted">The publication wallet is not configured on this deployment, so buy offers cannot be published.</p>
      ) : (
        <Account
          title="Publication wallet"
          note="Pays for publishing buy offers: about 1,500 sats each, the marker included. Send BCH to its address."
          account={sponsor}
          pusd={pusd}
        />
      )}
      <Account
        title="Oracle"
        note="Receives the oracle fee of market-price trades that use Campfire's oracle. It needs no funds: the oracle only signs prices."
        account={oracle}
        pusd={pusd}
      />
      <Account
        title="Arbiter"
        note="Receives the arbiter fee of trades that name Campfire's arbiter. It needs no funds: the arbiter signs decisions, never transactions."
        account={arbiter}
        pusd={pusd}
      />
    </div>
  );
}

function Account(props: {
  title: string;
  note: string;
  account: AccountBalance | AccountError;
  pusd: (units: string) => string;
  children?: ReactNode;
}) {
  const { account } = props;
  return (
    <div className="cf-stack" data-gap="2">
      <h3 className="cf-heading">{props.title}</h3>
      <p className="cf-small cf-muted">{props.note}</p>
      <dl className="cf-dl">
        <dt>Address</dt>
        <dd>
          <HashLink value={account.address} kind="address" /> <CopyButton value={account.address} />
        </dd>
        {isError(account) ? (
          <>
            <dt>Balance</dt>
            <dd className="cf-small">Could not be read: {account.error}</dd>
          </>
        ) : (
          <>
            <dt>Token address</dt>
            <dd>
              <HashLink value={account.tokenAddress} kind="address" /> <CopyButton value={account.tokenAddress} />
            </dd>
            <dt>BCH</dt>
            <dd>
              <span className="cf-mono">{formatBch(account.bchSats)}</span>
            </dd>
            <dt>PUSD</dt>
            <dd>
              <span className="cf-mono">{props.pusd(account.pusdUnits)}</span>
            </dd>
          </>
        )}
      </dl>
      {props.children}
    </div>
  );
}
