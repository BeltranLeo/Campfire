# Campfire protocol

Status: **approved design; escrow contract implemented** · Format version: `1` · Last updated: 2026-12-01

Campfire is a non-custodial peer-to-peer exchange of BCH and CashTokens (PUSD first) for fiat money. This document specifies the offer format, the trade process and the escrow contract.

Everything described here targets Bitcoin Cash **mainnet**. The escrow contract is implemented in [`contracts/CampfireEscrow.cash`](../contracts/CampfireEscrow.cash).

## 1. Actors

| Actor | Role | Keys | Can move escrowed funds? |
| --- | --- | --- | --- |
| **Seller** | Publishes a sell offer or takes a buy offer, locks BCH or tokens in escrow, receives fiat off-chain, releases. | Wallet keys (via WizardConnect) | Only to the buyer (`release`) |
| **Buyer** | Takes a sell offer or publishes a buy offer, pays fiat off-chain, receives the escrowed funds. | Wallet keys (via WizardConnect) | Only back to the seller (`cancel`) |
| **Arbiter** | Decides disputes. Signs a verdict, never a transaction. Named in the offer by public key. | One signing key | Only by choosing buyer or seller (`arbitrate`) |
| **Price oracle** | Signs exchange-rate quotes used by floating-price offers. Named in the offer by public key. | One signing key | No |
| **Service** | Web interface, API and database. Stores offers and trades created through the interface, relays chat, holds unsigned pending transactions. Publishes buy offers on the buyer's behalf and pays their network fee (section 2.1). | None that control user funds | No |

For now the service also acts as the default arbiter and the default price oracle. These are separate roles identified by separate public keys, so a future offer can name any other arbiter or oracle.

Until independent arbiters exist, the service lists only offers that name the Campfire arbiter. The arbiter key can give the escrow to either party, so a publisher who named a key of their own could take the coins back after being paid. An offer listed earlier with another arbiter is shown as closed, and the buyer's browser compares the arbiter in the terms with Campfire's before it lets the buyer mark a payment as sent.

### Keys

- **Wallet keys.** WizardConnect shares three extended public keys (`receive`, `change`, `defi`). The dapp derives public keys locally and the wallet keeps every private key. Each trade uses a fresh signing key from the `defi` path and a fresh payout address from the `receive` path.
- **Session keys.** A key pair generated in the browser for each trade. It is used only to encrypt payment details and chat (section 6). It has no authority over funds: losing it loses chat history, not money. A seller who loses it before the deposit cannot deposit, and the trade ends with nothing locked (section 6).
- **Service keys.** The arbiter key and the oracle key. They are kept as deployment secrets and never committed to the repository.

The service stores public keys and unsigned transactions only. It never stores a private key that can spend user funds.

### Identity and sign-in

Connecting a wallet with WizardConnect is the only sign-in. There are no accounts, passwords or e-mail addresses.

- A user's **identity** is the SHA-256 of the `defi` extended public key their wallet shares on connection. The same wallet yields the same identity on every visit.
- Knowing the extended public keys proves nothing: WizardConnect gives the same keys to every dapp the wallet connects to. So the first time the service sees a pair of `defi` and `receive` keys, it asks the wallet to sign a **sign-in challenge** with its `defi/0` key (below). Presenting keys already on record without a session token asks for the signature again: knowing the keys is never enough.
- Every sign-in, and every visit that resumes one with a session token, records the time in the identity's `lastSeenAt`. The service uses it only to hide the open offers of a publisher who has been away (section 2.1).
- A sign-in returns a **session token**, which the client keeps in the browser and sends in the `X-Campfire-Session` header. Every request that acts for an identity must carry that identity's token, or the answer is `401` (no valid token) or `403` (a token of another identity): publishing, paying for or closing an offer, listing one's trades, taking, accepting, declining, marking as paid, disputing and posting to the chat. Reads of an offer or a trade by its id stay public, and steps that carry a wallet signature (funding, settling) are proven by that signature.
- The token is `identity.expiresAt.mac`, where `mac` is `HMAC-SHA256(key, "CMPF-SESSION-v1|" ‖ identity ‖ "|" ‖ expiresAt)` with another key derived from the arbiter key. The service checks it by recomputing the MAC, so it stores no sessions. It lasts 30 days. Presenting a valid token with the keys on record renews it, so a returning visitor on the same browser signs once a month, not once per visit; another browser, or one with cleared storage, signs again.
- **Closing all sessions.** Someone who thinks another person is using their account can sign out everywhere: `DELETE /api/identities/sessions`, with their token. The service only keeps a number per identity, its **session epoch**, which starts at 0 and goes up by one each time. From epoch 1 on, the keys of both MACs, the token's and the sign-in nonce's, are `HMAC-SHA256(key, "CMPF-SESSION-EPOCH-v1|" ‖ epoch)`, so every token stops working at once, and a sign-in signed before cannot be used again. The identity's push subscriptions are deleted too. The browser that asks is also signed out: whoever holds a stolen token could ask as well, and only the wallet can sign in again. Trades and offers do not change, and a trade that someone else accepted cannot get a deposit (section 6).
- With the extended public key the service can check that the signing keys and payout addresses of a trade belong to that identity. It can therefore link all trades of one wallet, while those trades remain unlinked on-chain.

**Sign-in challenge.** WizardConnect cannot sign messages, only transactions, so the wallet proves it owns `defi/0` by signing a transaction that can never be broadcast:

1. The client asks `POST /api/identities/challenge` with both keys. The service answers a `nonce`, an `expiresAt` five minutes ahead and a random `salt`. The nonce is `HMAC-SHA256(key, "CMPF-SIGNIN-v1|" ‖ identity ‖ "|" ‖ SHA-256(receive key) ‖ "|" ‖ expiresAt ‖ "|" ‖ salt)`, with a key derived from the arbiter key, so the service keeps no state and every instance can check it.
2. The wallet signs, with `inputPaths = [[0, "defi", 0]]`, a transaction with one input and two outputs. The input spends output 0 of the made-up transaction `SHA-256("CMPF-SIGNIN-v1:" ‖ nonce)`, a coin of 10,000 sats locked to `defi/0`. Output 0 is an OP_RETURN with `CMPF-SIGNIN-v1` and the nonce; output 1 sends 9,500 sats back to `defi/0`, so the wallet shows a payment to itself.
3. The client sends the keys again to `POST /api/identities` with `proof: { expiresAt, salt, signedTransaction }`. The service recomputes the nonce, rebuilds the coin from the `defi` key and checks the signature with the BCH virtual machine (`src/protocol/signin.ts`).

The coin does not exist, so the transaction can never be confirmed, and the signature covers the coin, so it answers one challenge only. The nonce covers the `receive` key, so a signed challenge cannot register another one. Without a valid proof or session token, the answer is `401`. With one, the owner can also replace the `receive` key on record, which undoes a registration someone else made first. Selene and Paytaca both sign this challenge.

**What the service holds.** On connection the client sends the `defi` and `receive` extended public keys to `POST /api/identities`, and the service stores them unencrypted (in Postgres on Vercel) and never deletes them. It needs them to check the keys and payout addresses of each trade and to build the marker address of a buy offer. Whoever can read that database can derive every address of the wallet's `receive` and `defi` paths, read their balances and history, and link all of its trades. They cannot spend: no private key ever reaches the service. The `change` extended public key never leaves the browser, which uses it only to find the wallet's coins. No endpoint returns these keys to anyone else, and a counterparty receives only the keys derived for the trade they share. The wallet's addresses are also visible to the public Electrum server the browser queries to read balances and find unused addresses, together with the visitor's IP address.

**Names.** The interface does not show the identity hash. It shows a name derived from it, such as «Quiet Cedar» with its initials, the same on every screen, including the connected wallet's own button and menu (under «You appear as»). The hash stays in the menu as «Your fingerprint».

- The name is provisional. Nobody chooses it, which keeps the sign-in to one confirmation in the wallet, but it is a label to recognise someone, not a proof of who they are. There are 1,024 names, so two identities can share one, and since an identity costs nothing, a user could generate wallets until one lands on the name of a trusted seller.
- Planned, not built: a personal name that the user picks. It must be signed by the wallet, so that nobody can claim another identity's name, and unique across the service. Until then, trade counts and the offer page, not the name, are what a visitor should judge by.

### Reputation

The service shows, for each identity, the number of completed trades as seller and as buyer and the date of the first one.

- A trade counts when its escrow was spent by `release`, or by `arbitrate` in favour of that party.
- A seller's trades are backed by the seller's own signatures (funding and release). A buyer signs nothing on the normal path, so a buyer's trades are backed only by the payout address belonging to the identity.
- The counter is computed and attested by the service. It cannot be recomputed from the chain by a third party, and a user can inflate it by trading with a second wallet of their own. The interface states this next to the number.

### The buyer needs no BCH

A buyer starts with an empty wallet. Nothing in the protocol requires the buyer to own BCH:

- taking an offer, marking a trade as paid and opening a dispute are off-chain;
- `cancel` is the only transaction a buyer signs, and its miner fee comes from the escrow's fee budget (section 5), not from the buyer;
- receiving the funds requires no action from the buyer's wallet;
- publishing a buy offer needs no signature and no BCH either: the service builds the transaction and pays its fee (section 2.1).

Whoever sells is always the one who locks the funds, whichever side published the offer. The rule for both kinds of offer is: **the party that published the offer is the one who accepts a request, and the seller is always the one who deposits.**

## 2. Lifecycle

### 2.1 Offer

```mermaid
stateDiagram-v2
    [*] --> Published: seller broadcasts offer transaction
    Published --> Dormant: publisher away for 30 days
    Dormant --> Published: publisher comes back
    Published --> Closed: seller spends the marker output
    Dormant --> Closed: seller spends the marker output
    Published --> Expired: expiresAt reached (older offers only)
    Closed --> [*]
    Expired --> [*]
```

| Transition | Triggered by | Operation | Deadline |
| --- | --- | --- | --- |
| → Published | Seller | On-chain transaction with the offer `OP_RETURN` and a marker output (section 3) | — |
| Published → Closed | Seller | On-chain transaction spending the marker output (in format 2, burning the marker NFT) | Any time |
| Published → Dormant | Nobody | None; the service compares the publisher's `lastSeenAt` with the current time | 30 days after the publisher's last visit |
| Dormant → Published | Publisher | Signing in, or coming back with a session token (section 1) | — |
| Published → Expired | Nobody | None; only offers that carry an `expiresAt` (published before offers lost their end date) | `expiresAt` |

**No end date.** An offer stays open until its publisher spends the marker. An offer that ended on a date would leave its marker in the publisher's wallet marking nothing: in format 2 that is a Campfire NFT, and only the publisher's key can spend it, so neither the service nor a contract could clean it up. The service therefore refuses new offers that carry `expiresAt` (`400`). Offers listed before this rule keep their date and still expire on it.

**Dormant offers.** Without an end date, an offer can outlive its publisher's interest. The service therefore stops listing an open offer when its publisher has not been to Campfire for 30 days (`DORMANT_AFTER_SEC`, from `lastSeenAt`, section 1), and refuses to start a trade on it, which would wait for an answer that does not come. The offer stays open on-chain and its marker stays where it is: the next time the publisher connects their wallet, the offer is listed again, with nothing to sign or pay. `GET /api/offers/{txid}` shows it with the status `Dormant`; `GET /api/offers?onlyOpen=true` leaves it out. A fixed price can grow stale while an offer is open; a market price follows the oracle.

Publishing an offer locks no funds. An offer with a `min`–`max` range can be taken many times, each time for an amount the taker chooses within the range, until the publisher closes it.

**Buy offers.** A buyer who publishes an offer signs nothing and owns no BCH. The buyer's client sends the offer document and the index of a fresh `receive` address (`POST /api/offers/sponsored`); the service builds the usual offer transaction, pays its fee from its own wallet and broadcasts it. The 1,000-sat marker output goes to the buyer's `receive` address, not to the service, so the buyer closes the offer with the same transaction as any publisher, without depending on the service. The service stores the publisher in the offer record's `sellerIdentity` field, a name that dates from when only sell offers existed.

The service limits what it pays for. A fresh wallet is a new identity (section 1), so only the daily limit across everyone bounds its spending; the limit per identity is a courtesy that a fresh wallet gets around.

| Limit | Value | When it is reached |
| --- | --- | --- |
| Paid publications in any 24 hours, across all identities | 100 | `429` |
| Paid offers one identity may have open at once | 3 | `429` |
| The service wallet cannot pay | — | `429` |

`GET /api/offers/sponsored?identity=…` returns the limits, what is used and when the next slot frees up, so the interface states the real numbers. The service pays only for offers it can serve: they must name the Campfire arbiter, which also issues the verdict when a payment window ends, and a market price must use the Campfire oracle with the pair of the offer's coin and currency (`BCH/ARS`, `PUSD/USD`…) that the oracle signs. The ordinary `POST /api/offers` accepts sell offers only: a buy offer signed by its own buyer would skip these limits.

### 2.2 Trade

```mermaid
stateDiagram-v2
    [*] --> Requested: taker requests the offer
    Requested --> Accepted: publisher accepts
    Requested --> Dropped: publisher declines, taker withdraws or request window ends
    Accepted --> Funded: seller funds escrow
    Accepted --> Dropped: funding window ends
    Funded --> Dropped: deposit replaced before it was cleared
    Funded --> Paid: buyer marks fiat as sent
    Funded --> Cancelled: buyer cancels
    Funded --> ResolvedSeller: payment window ends
    Funded --> Disputed: either party
    Paid --> Released: seller releases
    Paid --> Cancelled: buyer cancels
    Paid --> Disputed: either party
    Disputed --> ResolvedBuyer: arbiter verdict
    Disputed --> ResolvedSeller: arbiter verdict
    Disputed --> Released: seller releases
    Disputed --> Cancelled: buyer cancels
    Funded --> Refunded: refundTime reached
    Paid --> Refunded: refundTime reached
    Disputed --> Refunded: refundTime reached
    Dropped --> [*]
    Released --> [*]
    Cancelled --> [*]
    ResolvedBuyer --> [*]
    ResolvedSeller --> [*]
    Refunded --> [*]
```

| Transition | Triggered by | Operation | Deadline |
| --- | --- | --- | --- |
| → Requested | Taker: the buyer on a sell offer, the seller on a buy offer | Off-chain: the taker sends amount, signing key, payout address and session key. For floating offers the oracle issues a signed quote, the reference price. | Offer must be Published |
| Requested → Accepted | Publisher: the seller on a sell offer, the buyer on a buy offer | Off-chain: the publisher adds signing key, payout address and session key (and, on a sell offer, the encrypted payment details). For floating offers the oracle quotes the price again (see below). The trade terms are now complete and `tradeId` is fixed (section 3.3). | Request window: 60 min |
| Accepted → Funded | Seller | **On-chain:** wallet pays the escrow address. On a buy offer the encrypted payment details go with the deposit (section 6). | Funding window: 30 min |
| Funded → Paid | Buyer | Off-chain: buyer marks the fiat payment as sent. | Payment window from the offer (default 60 min), from when the deposit is checked |
| Paid → Released | Seller | **On-chain:** `release`, signed by the seller, pays the buyer. | Before `refundTime` |
| Funded/Paid → Cancelled | Buyer | **On-chain:** `cancel`, signed by the buyer, pays the seller. | Before `refundTime` |
| Funded → ResolvedSeller | Arbiter | Off-chain verdict for the seller, issued automatically when the payment window ends and the buyer has not marked the trade as paid. **On-chain:** `arbitrate`. | End of payment window |
| → Disputed | Buyer or seller | Off-chain: the party opens a dispute and hands the chat key to the arbiter. | Any time after Funded |
| Disputed → Resolved* | Arbiter | Off-chain signed verdict. **On-chain:** `arbitrate`, broadcast by anyone. | Before `refundTime` |
| → Refunded | Anyone | **On-chain:** `refund` pays the seller. No signature needed. | From `refundTime` (acceptance + 14 days by default; the party who accepts may choose between 7 and 30 days) |

### Buy offers

The states, the escrow contract, the `tradeId` and the windows are the same. Only who does each step changes:

| Step | Sell offer | Buy offer | Signs |
| --- | --- | --- | --- |
| Publish | Seller | Buyer; the service builds it and pays the fee | Sell yes, buy no |
| Take → `Requested` | Buyer chooses the amount | Seller chooses the amount | No |
| Accept → `Accepted` | Seller, with payment details | Buyer, with their keys only | No |
| Deposit → `Funded` | Seller | Seller, who now sends the payment details | Yes |
| Pay → `Paid` | Buyer | Buyer | No |
| Release → `Released` | Seller | Seller | Yes |

The request on a buy offer already carries the seller's keys, so a `Requested` trade has its `sellerIdentity` and its `buyerIdentity` (the publisher) from the start, and each finds it under their own identity. The trade record keeps the `side` of the offer it came from; records without one are sell trades. The publisher can decline a request (`POST /api/trades/:id/decline`); the taker cannot accept or decline it, but can withdraw it while it waits (`POST /api/trades/:id/withdraw`, no signature: nothing is on-chain yet), which records `withdrawnAt`.

**Request window and price at acceptance.** The publisher has one hour from the request (`requestExpiresAt`) to accept, or the request lapses. An offer can wait for days, so the service tells the publisher with a push notification when it is taken (section 6, *Notifications*). On a floating offer the price is quoted again when the publisher accepts, and the terms carry that quote. If the new price moved against the taker by more than 2% from the reference (up for a buyer who takes a sell offer, down for a seller who takes a buy offer), nothing is accepted: the trade stays `Requested` with the new quote and `repricedAt`, and gets a fresh hour. The taker confirms the new price (`POST /api/trades/:id/confirm-price`), which makes it the reference and starts another hour for the publisher, or withdraws the request. A move in the taker's favour needs no confirmation. Requests made before the hour existed lapse with their 10-minute quote (`quoteExpiresAt`).

States before Funded exist only in the service database. From Funded onward, the escrow UTXO is the source of truth and the service state is a convenience.

**Requests at the same time.** Each trade record carries a `version`, and a save goes through only if the version is still the one that was read. A request that lost the race reads the trade again and decides from its new state, so it never erases what the other one recorded. When the payment window ends, the verdict for the seller is saved before `arbitrate` is broadcast: a payment marked in time keeps the coins in the escrow. Once a trade is Funded, reporting the deposit again saves nothing, and the seller's payment details can no longer change.

**Checking the deposit.** Until a block has the escrow deposit, the seller could spend the same coins in another transaction and keep them after being paid. So the buyer pays only once the deposit is cleared, in one of two ways (`src/protocol/depositNodes.ts`):

- **A payment up to 50 USD** (`FAST_PAYMENT_MAX_USD`) is cleared when several nodes have the deposit. Five seconds after it is recorded, eight public Electrum servers, each with its own operator and node, are asked for the transaction. At least four up-to-date ones must answer, and every one that answers must have it. A node keeps the first of two conflicting transactions and refuses the other, so one without the deposit may have its replacement. If they do not agree, the payment waits for a block like any other.
- **A larger payment** is cleared by one confirmation. So is one whose value in dollars is not known. The service values the fiat amount with the oracle's price when it records the deposit, and stores the answer as `waitsForBlock`.

This lowers the risk of a payment before a block, it does not remove it: a transaction handed straight to a miner is seen by none of these nodes. The limit is per trade, and it is what a buyer can lose.

- When the service records the deposit, the trade is `Funded` with no `paymentDeadline`. The service returns no payment details to either party and refuses to mark the trade as paid.
- Each read of the trade then makes the service check the deposit, at most every 10 seconds. Once cleared, the service sets `payableAt` and `paymentDeadline`, so the whole payment window runs from then, and tells the buyer with a push notification.
- The browsers of both parties make the same check, and read the trade when the deposit is cleared. A hidden tab asks for the block only. If neither has Campfire open, the window starts at the next read.
- The buyer's browser enables "I've sent the payment" only when it clears the deposit itself, and keeps asking the nodes until a block has it. It takes only `waitsForBlock` from the service.
- A deposit that is neither in a block nor waiting for one 24 hours after it was recorded was replaced: the trade is `Dropped`.

Double-spend proofs (DSProofs) are not used. Bitcoin Cash Node does not create them when either transaction is signed with `SIGHASH_UTXOS`. WizardConnect wallets sign that way (type `0x61`), and a dishonest seller can always choose it for the second transaction, so the absence of a proof says nothing.

The release needs no wait: only the contract's paths can spend the escrow, so the coins the buyer receives are usable as soon as the release reaches the network.

## 3. Offer format

### 3.1 Offer transaction

An offer is published by a transaction from the seller's wallet with these outputs:

| Output | Content |
| --- | --- |
| 0 | `OP_RETURN` with the fields below |
| 1 | Marker: 1,000 sats to a fresh address of the seller. The offer is open while this output is unspent. |
| 2 | Change (optional) |

This is format 1. Format 2 (section 3.4) carries the same offer JSON and the same `OP_RETURN` fields, with format version `0x02`, and replaces the plain marker with an NFT. The service accepts both; offers published in format 1 keep working until they close or expire.

`OP_RETURN` data pushes, in order:

| # | Field | Size (bytes) | Value |
| --- | --- | --- | --- |
| 1 | Protocol identifier | 4 | ASCII `CMPF` |
| 2 | Format version | 1 | `0x01`, or `0x02` for an NFT marker (section 3.4) |
| 3 | Message type | 1 | `0x01` = offer |
| 4 | Arbiter public key | 33 | Compressed secp256k1 key |
| 5 | Oracle public key | 33 | Compressed secp256k1 key; 33 zero bytes for a fixed-price offer |
| 6 | Offer content hash | 32 | SHA-256 of the offer JSON bytes |

Total: about 110 bytes including push opcodes, within the 223-byte standardness limit for data outputs.

The offer is identified by the transaction ID of this transaction (`offerTxid`).

### 3.2 Offer JSON (version 1)

The JSON document carries everything that does not need to be on-chain. Its bytes are stored exactly as hashed; clients must verify the SHA-256 against the `OP_RETURN` before showing an offer. The hash is the digest of an IPFS CIDv1 (`raw` codec, `sha2-256`), so the same document can be pinned on IPFS without changing the on-chain record.

```json
{
  "v": 1,
  "side": "sell",
  "asset": "BCH",
  "assetDecimals": 8,
  "fiat": "ARS",
  "price": { "type": "floating", "pair": "BCH/ARS", "marginBps": 250 },
  "min": "100000",
  "max": "5000000",
  "paymentMethods": ["bank-transfer"],
  "paymentWindowSec": 3600,
  "terms": "Free text shown to the buyer before taking the offer.",
  "arbiter": "02…",
  "oracle": "03…"
}
```

| Field | Type | Notes |
| --- | --- | --- |
| `v` | integer | Format version. Must equal the on-chain version. |
| `side` | string | `"sell"`: the publisher sells and deposits. `"buy"`: the publisher buys and a seller takes the offer. The on-chain record is the same for both. |
| `asset` | string | `"BCH"` or a 64-character token category ID in hex. |
| `assetDecimals` | integer | 8 for BCH, 2 for PUSD. |
| `fiat` | string | ISO 4217 currency code. |
| `price` | object | `{ "type": "fixed", "value": "<fiat per whole asset unit>" }` or `{ "type": "floating", "pair": "<ASSET/FIAT>", "marginBps": <integer> }`. The margin is in basis points over the oracle price and may be negative. |
| `min`, `max` | string | Amount range in base units of the asset (satoshis, or token base units). |
| `paymentMethods` | string array | Free identifiers; the actual account details are never in the offer. |
| `paymentWindowSec` | integer | Time the buyer has to mark the trade as paid after funding. |
| `terms` | string | Optional free text. |
| `expiresAt` | integer | Optional Unix time, found only in older offers: the offer expires then. The service refuses it in new offers (section 2.1). |
| `arbiter`, `oracle` | string | Must equal the on-chain keys. `oracle` is omitted for fixed-price offers. |

**Limits.** Only the hash goes on-chain, so the service bounds what it stores: the exact JSON is at most 4,096 bytes, `paymentMethods` has at most 5 entries of at most 30 characters, `terms` has at most 500 characters, and fields that are not in the table above (in the document or in `price`) are refused.

For now the service stores and serves this document by its hash; `GET /api/offers` returns each offer's parsed `document`, and `GET /api/offers/doc/{contentHash}` the exact bytes to check against the hash. Pinning to public IPFS is future work (section 9).

### 3.3 Trade terms and `tradeId`

When the seller accepts, both clients hold the same trade-terms document:

```json
{
  "v": 1,
  "offerTxid": "…",
  "asset": "BCH",
  "amount": "250000",
  "fiat": "ARS",
  "fiatAmount": "1234.56",
  "quote": { "pair": "BCH/ARS", "price": "…", "timestamp": 1794900000, "signature": "…" },
  "marginBps": 250,
  "sellerPk": "…", "buyerPk": "…", "arbiterPk": "…", "oraclePk": "…",
  "sellerPayoutPkh": "…", "buyerPayoutPkh": "…",
  "sellerSessionPk": "…", "buyerSessionPk": "…",
  "refundTime": 1796109600,
  "nonce": "…",
  "fees": [
    { "role": "arbiter", "pkh": "…", "satoshis": "625" },
    { "role": "oracle", "pkh": "…", "satoshis": "625" }
  ],
  "buyerFeeBps": 50
}
```

`fiatAmount` is the price of `amount` with the margin, plus `buyerFeeBps` of it when present: the buyer took this sell offer and pays the service fees back (section 5.1). `fiatAmount = amount × price × (1 + marginBps/10000) × (1 + buyerFeeBps/10000)`, rounded half-up to cents once, at the end.

`tradeId` = SHA-256 of these bytes. It is a constructor parameter of the escrow contract, so the escrow address commits to every term: the price, the oracle that signed it, the fiat amount, the session keys and the service fees (section 5.1). Anyone holding the document can recompute the address and check it against the chain.

**Price quote.** For a floating offer, the oracle signs `SHA-256("CMPF-QUOTE" ‖ pair ‖ price ‖ timestamp)` with its key. The fields are joined with no separator, so a quote is valid only when `pair` is capital letters and one `/` (no digits) and `timestamp` has exactly 10 digits: that leaves a single way to split the signed bytes back into fields. Clients verify the signature against the oracle key in the offer before accepting. The contract does not verify the quote; it commits to it through `tradeId`, and the arbiter checks it in a dispute. For a fixed offer, `quote` is omitted and the price comes from the offer.

### 3.4 NFT markers (format 2)

**Why.** A 1,000-sat marker is an ordinary coin: a wallet that knows nothing about Campfire spends it to pay for something else, and the offer closes without its publisher meaning to. A CashTokens NFT is set apart by every token-aware wallet, which never spends it as plain BCH; it shows up in the wallet as a ticket for the offer; and all open offers can be found by looking for the live NFTs of one category.

**The marker.** An immutable NFT (no capability) of the Campfire offer category, holding 1,000 sats, at the publisher's identity address: the token-aware (`z…`) form of `receive/0`. Its 33-byte commitment is:

| Bytes | Field | Value |
| --- | --- | --- |
| 0 | Side | `0x01` = sell offer, `0x02` = buy offer |
| 1–32 | Offer content hash | The hash in the `OP_RETURN` (section 3.1) |

The offer is open while that exact output (`offerTxid`, output 1) is unspent, not while the NFT exists somewhere. Any spend closes the offer: burning the NFT, moving it to another address or selling it. Someone who receives a marker NFT from its publisher therefore gets no offer with it. Campfire closes an offer by spending the NFT into a plain BCH output at the same address, which burns it (`buildCloseNftOfferTransaction`, `src/protocol/marker.ts`).

**Identity address.** Every format-2 marker of a wallet goes to the same address, `receive/0`, and the service refuses any other (`markerReceiveIndex` must be 0). All of a publisher's offers are therefore linked on-chain, which gives them a public history of offers that later versions can build reputation on. Trades are not linked to it: escrow keys and payout addresses stay fresh for each trade, and the escrow contract does not name the offer. Two things can still link, and neither is a weakness the protocol can remove:

- `receive/0` is the address that many wallets show for receiving payments, so whoever paid the publisher there can tell which offers are theirs.
- The seller's escrow deposit is paid with coins already in their wallet, and coins from the identity address can fund it, because that is where many wallets keep their balance. How well a deposit is kept apart from the identity depends on the seller's own coin habits (address reuse, coin control), which no web page can guarantee. What Campfire does guarantee is that the coins a trade pays out always go to a fresh address of the recipient.

This address is not the Campfire identity of section 1, which is the hash of the `defi` key; it only gathers the wallet's offers. A marker NFT proves nothing on its own: the minter lets anyone mint one to any address, and once moved it no longer marks an open offer. Whether an offer is open is known from the service's record and the unspent marker output, not from holding the NFT.

**Future work: a portable identity.** An identity and its reputation belong to one wallet: a new seed starts from zero. Two designs are open. An identity NFT, minted once by the covenant and spent and returned in every publication, could move to another wallet, but it could also be sold along with its reputation. A signed hand-over, in which the old identity's `defi/0` key signs the new identity's key, moves the history once and cannot be traded. The two can also be combined: an identity NFT whose reputation follows only a signed hand-over.

**Who mints.** Only a minting NFT can create NFTs of a category, so Campfire keeps its minting NFTs in a covenant, `CampfireOfferMinter` (`contracts/CampfireOfferMinter.cash`), which has no key and no owner. Anyone may spend a minter UTXO to publish one offer, and the contract then requires:

| Output | Rule |
| --- | --- |
| 0 | A format-2 offer `OP_RETURN` (111 bytes, prefix `6a04434d504601020101`), without tokens |
| 1 | One immutable NFT of the category whose commitment is a side byte followed by the hash from output 0 |
| 2 | The minting NFT, back at the covenant with the same commitment and at least the same value |
| 3 | Optional change, without tokens; no further outputs |

The minter must be input 0, so a transaction cannot carry two minters, and no output other than 1 may hold tokens, so nothing else of the category is minted. The covenant cannot read the offer JSON: it does not check that the side byte matches the document's `side`. The service does, and refuses to list an offer whose marker is of another category or whose commitment does not match its side and hash.

| Input | Content |
| --- | --- |
| 0 | A minter UTXO (unlocked by the covenant's `mint()`, no signature) |
| 1… | The publisher's plain BCH coins, which pay the marker and the fee |

**Minter lanes.** Each publication spends a minter UTXO and creates a new one, so a minter is a lane that carries one publication at a time. The next publication can follow at once, without waiting for a block, because it spends the new UTXO while it is still unconfirmed. What collides is two publications built at the same moment from the same UTXO: both spend the same outpoint, the network keeps the first, and the second is rejected and has to be built and signed again. The genesis transaction (section 3.5) therefore creates four lanes, each a minter UTXO numbered by a one-byte commitment (`00` to `03`), and clients pick one at random. Two publishers who build at the same moment then share a lane one time in four, and a rejected publication is published again from a lane picked anew.

The number of lanes is fixed for this category. A minting NFT could mint more minting NFTs, but the covenant forbids it (output 2 returns the same minter and no other output may hold tokens), so nobody can add lanes, and nobody can remove one either: the covenant always returns it. More lanes would take a new version of the covenant with a function that splits a minter in two.

**WizardConnect.** The wallet signs only its own inputs (`inputPaths` starts at index 1); the minter's unlocking bytecode is complete before the wallet sees the transaction. This is the same request format as the escrow deposit, which already spends token outputs.

**Buy offers.** The service builds a format-2 offer with its own coins as inputs 1… and the marker at the buyer's identity address, so the buyer closes it without the service, as in format 1.

### 3.5 Metadata registry (BCMR)

The offer category publishes a Bitcoin Cash Metadata Registry, so wallets show a marker as a "Sell offer" or "Buy offer" from "Campfire offer" with the Campfire logo, instead of an unknown token. Every text is in English. The registry is built by `buildOfferRegistry` (`src/protocol/bcmr.ts`) and served at `https://campfire.cash/.well-known/bitcoin-cash-metadata-registry.json`.

| Part | Content |
| --- | --- |
| Identity | Name "Campfire offer", symbol `CAMPFIRE`, icon `https://campfire.cash/bcmr/campfire-offer.png`, links to the site and the source code |
| NFT field | `offerHash`, hex |
| `parse.bytecode` | `00cf517f7c6b6b` (`OP_0 OP_UTXOTOKENCOMMITMENT OP_1 OP_SPLIT OP_SWAP OP_TOALTSTACK OP_TOALTSTACK`): the side byte becomes the NFT type and the rest the `offerHash` field |
| NFT types | `01` "Sell offer", `02` "Buy offer" |

**On-chain publication.** The category's ID is the TXID of its authbase transaction, and the genesis transaction spends that transaction's output 0. The genesis transaction is therefore the next link of the category's authchain, and it carries the publication output `OP_RETURN <'BCMR'> <SHA-256 of the registry> <'campfire.cash'>`. A bare domain means the well-known path, and the hash is in `OP_SHA256` byte order. Its output 0, a plain 1,000-sat output to the key that created the category, is the identity output: as long as it stays unspent, the genesis transaction is the authhead and this publication is the current one. Spending it without a new publication would leave wallets with no registry on-chain.

| Genesis output | Content |
| --- | --- |
| 0 | Identity output (1,000 sats, no token) |
| 1…N | Minting NFTs at the minter covenant (N = 4 by default) |
| N+1 | BCMR publication |
| N+2 | Change (optional) |

**On mainnet.** Category `dfe5f513117cd41512a2230be4e8dd4a6659b5e3ed41a8e6813be7a32ef60096`, created by genesis transaction [`696cd711…ecede9`](https://blockchair.com/bitcoin-cash/transaction/696cd7114e0f6c0a5bf529d27eeb8e40512f923626e6204bcadf1ac1a7ecede9). Its registry is `public/.well-known/bitcoin-cash-metadata-registry.json`, SHA-256 `8fc5f9ae0bba2687967b0b93e2eba0ffe8ec2a44e5b47f6f42932b10f90f7269`.

`scripts/offer-genesis.ts` builds this transaction, writes the registry file before broadcasting, and prints the category for `CAMPFIRE_OFFER_CATEGORY`. The registry's bytes must not change after the genesis: wallets compare their hash with the publication. Changing the metadata means a new publication that spends the identity output.

**What is not in the registry.** The details of each offer (price, amounts, payment methods) stay in the offer JSON. A registry that changed with every offer would no longer match the hash committed on-chain, and few wallets show parsed NFT fields yet.

## 4. Escrow contract

One contract instance per trade, written in CashScript (`^0.14.0`), deployed as P2SH32.

### 4.1 Parameters

| Parameter | Type | Meaning |
| --- | --- | --- |
| `sellerPk` | `pubkey` | Seller's signing key for this trade |
| `buyerPk` | `pubkey` | Buyer's signing key for this trade |
| `arbiterPk` | `pubkey` | Arbiter's key, taken from the offer |
| `sellerPayoutPkh` | `bytes20` | Hash of the seller's payout key |
| `buyerPayoutPkh` | `bytes20` | Hash of the buyer's payout key |
| `tradeId` | `bytes32` | Hash of the trade terms |
| `refundTime` | `int` | Unix timestamp (`>= 500,000,000`) after which the seller can be refunded |

### 4.2 Payout rule

Every path pays the whole escrow UTXO to exactly one of the two payout addresses fixed in the contract. No signer chooses the destination. All paths enforce:

- the transaction has exactly one input and one output;
- output 0 is P2PKH to the path's payout hash;
- output 0 carries the same token category, token amount and NFT commitment as the escrow input;
- output 0 value ≥ escrow value − 1,000 sats (the maximum miner fee).

### 4.3 Spending paths

| Path | Pays | Requires | Used when |
| --- | --- | --- | --- |
| `release(sig)` | Buyer | Transaction signature by `sellerPk` | Seller confirms the fiat arrived |
| `cancel(sig)` | Seller | Transaction signature by `buyerPk` | Buyer gives up the trade |
| `arbitrate(datasig, verdict)` | Buyer if `verdict = 0x01`, seller if `0x02` | Data signature by `arbiterPk` over `tradeId ‖ verdict` | Dispute, or payment window expired |
| `refund()` | Seller | `tx.time >= refundTime` | Nothing else happened in 14 days |

Notes:

- `arbitrate` and `refund` need no wallet signature, so anyone can broadcast them. They can only pay the address fixed in the contract.
- The verdict is bound to one trade by `tradeId`, so it cannot be replayed on another escrow.
- The arbiter cannot take the funds: there is no path that pays a third address.
- **If the arbiter disappears**, `release` and `cancel` still work, so the parties can settle either way by agreement. If they do not agree, `refund` returns the funds to the seller at `refundTime`.
- `refund` favours the seller. A buyer who has paid must open a dispute well before `refundTime`.

Contract implementation ([`contracts/CampfireEscrow.cash`](../contracts/CampfireEscrow.cash)):

```cashscript
pragma cashscript ^0.14.0;

function requirePayout(bytes20 payoutPkh) {
    require(tx.inputs.length == 1, "only one input allowed");
    require(tx.outputs.length == 1, "only one output allowed");
    require(tx.outputs[0].lockingBytecode == new LockingBytecodeP2PKH(payoutPkh), "wrong payout address");
    require(tx.outputs[0].tokenCategory == tx.inputs[0].tokenCategory, "token category changed");
    require(tx.outputs[0].tokenAmount == tx.inputs[0].tokenAmount, "token amount changed");
    require(tx.outputs[0].nftCommitment == tx.inputs[0].nftCommitment, "NFT commitment changed");
    require(tx.outputs[0].value >= tx.inputs[0].value - 1000, "fee above 1000 satoshis");
}

contract CampfireEscrow(
    pubkey sellerPk,
    pubkey buyerPk,
    pubkey arbiterPk,
    bytes20 sellerPayoutPkh,
    bytes20 buyerPayoutPkh,
    bytes32 tradeId,
    int refundTime
) {
    function release(sig sellerSig) {
        requirePayout(buyerPayoutPkh);
        require(checkSig(sellerSig, sellerPk), "invalid seller signature");
    }

    function cancel(sig buyerSig) {
        requirePayout(sellerPayoutPkh);
        require(checkSig(buyerSig, buyerPk), "invalid buyer signature");
    }

    function arbitrate(datasig arbiterSig, bytes1 verdict) {
        require(verdict == 0x01 || verdict == 0x02, "unknown verdict");
        bytes20 winnerPkh = sellerPayoutPkh;
        if (verdict == 0x01) {
            winnerPkh = buyerPayoutPkh;
        }
        requirePayout(winnerPkh);
        require(checkDataSig(arbiterSig, tradeId + verdict, arbiterPk), "invalid arbiter verdict");
    }

    function refund() {
        requirePayout(sellerPayoutPkh);
        require(tx.time >= refundTime, "refund time not reached");
    }
}
```

### 4.4 Signing with WizardConnect

`release` and `cancel` are the only steps where a wallet signs a contract input. The dapp builds the transaction with a placeholder signature and sends it with `inputPaths = [[0, "defi", <index>]]`; the wallet fills in the signature using `SIGHASH_ALL | SIGHASH_FORKID | SIGHASH_UTXOS`. Support for placeholder signatures in contract inputs depends on the wallet and must be tested before anything else is built.

## 5. BCH and CashTokens

The same contract handles BCH and any CashToken, because the payout rule copies the token fields from input to output.

| | BCH trade | Token trade (PUSD) |
| --- | --- | --- |
| Escrow UTXO value | amount + 1,000 sats | 7,000 sats |
| Escrow UTXO tokens | none | amount, in token base units |
| Buyer receives | ≥ amount in BCH | the tokens, plus ≥ 6,000 sats |

- 1,000 sats of the escrow value is the fee budget for the spending transaction. Whatever is not used as fee goes to the recipient.
- A token escrow carries 6,000 sats besides the fee budget: 1,000 for the token output itself and 5,000 so that a buyer with no BCH can move the tokens afterwards. The contract rule is the same for both asset types; only the amount the seller funds differs.
- PUSD on mainnet: category `2469acc5afa4b10cb5b5c04afb89c3a3ffd61c5da9c01e26d00951cae2a02544`, 2 decimals.
- Before the buyer is told the escrow is funded, the client checks that a UTXO at the escrow address holds the exact value, category and token amount from the trade terms.
- Payout addresses for token trades are shown in the token-aware format (`bitcoincash:z…`).

### 5.1 Service fees

Whoever takes an offer pays a fee to the arbiter and, on a floating-price trade, to the price oracle; publishing is free, which rewards those who bring liquidity. The fees are extra outputs of the funding transaction, next to the escrow output, so the escrow contract does not change.

- **Who pays.** The seller always builds the funding transaction, so the seller always pays the fee outputs. On a buy offer the seller is the taker, and that is the end of it. On a sell offer the buyer is the taker and pays them back with the price, in fiat: the terms carry `buyerFeeBps`, the sum of the rates of the roles actually paid, and `fiatAmount` includes it (section 3.3). The buyer therefore needs no BCH. When the price is quoted again at acceptance, the same `buyerFeeBps` applies to the new price.

- **Rates.** Basis points of the trade's value, one rate per role (0.25% each by default). The administrator changes them with `POST /api/admin/fees` (admin token), from the arbiter console; `GET /api/fees` returns them. Each rate is a whole number between 0 and 500 (5%).
- **Fixed per trade.** The service computes the fees when the trade is requested, shows them with the request and copies them into the trade terms (`fees`), so they are part of `tradeId`. A later change of rates does not affect a trade already requested.
- **Value.** A BCH trade is worth its amount. A PUSD trade is worth its dollar amount at the oracle's BCH/USD price at request time. A trade in any other token pays no fee.
- **Paid in BCH.** Each fee is a P2PKH output, without tokens, to `hash160` of the role's key in the terms (`arbiterPk`, `oraclePk`). If the offer names another arbiter, that arbiter is paid.
- **Rounding and dust.** Fees round down; a fee below 546 sats is left out.
- **Balances.** `GET /api/admin/accounts` (admin token) returns the addresses and BCH and PUSD balances of the service's fee addresses and of the wallet that pays for buy offers (section 2.1). The arbiter console shows them.
- **Sending from the publication wallet.** `POST /api/admin/wallet/send` (admin token) with `{ to, asset, amount }` sends BCH or a fungible CashToken from the wallet that pays for buy offers to any mainnet address. `asset` is `"BCH"` or a token category; `amount` is a whole number of its base units as a string, or `"all"`. It returns `{ txid, to, asset, amount, feeSats }`. A BCH payment never spends coins that carry tokens. A token payment needs a token-aware address (`z…`), sends 1,000 sats with the tokens, takes the fee from the wallet's BCH and never spends coins that carry an NFT. The key stays on the server. It cannot send from the fee addresses.
- **Fixed-price offers** have no oracle, so they pay no oracle fee.
- **Checks.** The terms are refused if a fee pays a key other than its role's, appears twice, is below the dust limit, or, on a BCH trade, is above 5% of the amount. The seller's client refuses terms whose fees differ from the ones shown with the request. The service counts the trade as funded only if the funding transaction has an output of at least each fee to its address.
- **Not refundable.** The fees are paid with the deposit, so they stay paid if the trade is later cancelled or refunded.
- Trades whose terms have no `fees` field (all trades before this section existed) pay no fee. Trades whose terms have `fees` but no `buyerFeeBps` (buy offers, and sell offers requested before the taker paid) leave the fees with the seller.
- **Checks on `buyerFeeBps`.** A whole number from 1 to 1,000 (both roles at the highest rate), and only with `fees`. The arbiter console recomputes `fiatAmount` with it, so a dispute can check what the buyer owed.

## 6. Payment details and chat

| Data | Encrypted for | Stored where | Revealed when |
| --- | --- | --- | --- |
| Seller's payment details | Buyer's session key | Seller's browser; ciphertext on the service | When the deposit is checked (section 2.2) |
| Chat messages | Shared trade key | Ciphertext on the service | Immediately, to the two parties |
| Chat and payment details, for the arbiter | — | — | Only when a party opens a dispute and hands over the trade key and the payment details key |

- Each party generates a session key pair in the browser when the trade starts. Both public keys are part of the trade terms, so they are committed by `tradeId`.
- The shared trade key is derived with ECDH from the two session keys and used with an authenticated symmetric cipher (AES-256-GCM).
- On a sell offer, the seller's client encrypts the payment details for this trade when accepting and uploads the ciphertext. The service releases it to the buyer when the deposit is checked (section 2.2). Payment details are entered per trade and never appear in an offer.
- **The seller deposits only from a browser that has the session key in the terms.** The seller's signing key and payout address are derived from the wallet's public keys, so someone with a stolen sign-in could accept a trade with them, a session key of their own and another bank account. Every other check would pass, and the buyer would pay that account. The session key is the only term that tells the two apart, so the seller's browser refuses to build the deposit when the key is missing, as when it is a different one (`checkAcceptedTrade` in `src/web/seller.ts`). A seller who accepted in another browser deposits there. The service cannot check this for them.
- On a buy offer the seller does not know who they are paying until the buyer accepts and their session key becomes part of the terms. The seller therefore sends the ciphertext **with the deposit** (`POST /api/trades/:id/funding`, with `encryptedPaymentDetails` and `paymentDetailsSignature`). The service refuses the deposit without them, before broadcasting anything, so a rejected request never leaves a deposit on the network without details.
- The buyer can derive the same ECDH key as the seller, so a ciphertext alone does not show who wrote it: a buyer could encrypt an account of their own and later show it to an arbiter as the one they paid. On a buy offer the seller therefore signs the ciphertext with their session key: a Schnorr signature over `SHA-256("CMPF-PAYMENT-DETAILS-SIG-v1:" ‖ tradeId in hex ‖ ":" ‖ ciphertext)`. The session key is committed by `tradeId`, so the service, the buyer and the arbiter can each check the signature. The service stores it next to the ciphertext.
- The signature shows who wrote the details, not whether there were others before. The service therefore keeps the first ones and refuses any others for the same deposit. The buyer's browser does not rely on that: it keeps the first details it opens for a trade, encrypted as they came, compares them with what the service sends later, and warns the buyer, showing both, if they are not the same (`src/web/payTo.ts`). A buyer who opens the trade in another browser has no first copy there to compare with.
- With a dispute, the party's browser also hands over the payment details key (`paymentDetailsKeyHex`), which is derived apart from the chat key. The arbiter's view of the chat (`?arbiter=true`) then carries `paymentDetails`: the text each party's key opens and, on a buy offer, whether the seller signed the ciphertext. AES-GCM does not tie a ciphertext to one key: a seller could prepare one that a made-up key opens as another account. The texts are therefore kept apart by who handed over the key, and the console warns when they differ or when only one party gave one.
- Every chat message is signed by its author's session key: a Schnorr signature over `SHA-256("CMPF-CHAT-SIG-v1:" ‖ tradeId in hex ‖ ":" ‖ ciphertext)`. Both parties hold the chat key, and the arbiter should not have to take the service's word for who wrote what, so without the signature one party could post a message in the other's name ("payment received") and show it to the arbiter. The service accepts a message only if the signature matches the session key of the role it claims, refuses the same signed message twice, and checks every signature again when it decrypts the chat for the arbiter, who sees which role signed each message. The chat therefore opens once the trade is accepted and both session keys are in the terms.
- A receipt (proof of payment) is a chat message whose plaintext is `cmpf-image:v1:<mime>:<base64>`, with `mime` one of `image/jpeg`, `image/png` or `image/webp`. It is encrypted and signed exactly like text, so both parties can send one while the chat is open and the arbiter reads it in a dispute like any other message. The browser shrinks the image to at most 150 KB before sending. The service cannot tell an image from text, so its ciphertext cap is the larger of the two. Clients show only a well-formed image, never its raw text, and refuse to send typed text that starts with the prefix.
- `GET /api/trades/:id/chat` answers only the two parties (by their session token) and the admin. It takes an optional `since` (whole Unix seconds) and returns only messages created at or after it; the arbiter's view (`?arbiter=true`) takes the same parameter. Messages are ordered by second, so clients ask from a few seconds before the newest message they hold and drop repeats by `id`, instead of counting messages. An optional `have` (up to 50 message ids, separated by commas) leaves out messages the client already holds from those seconds, so a receipt is not sent again on every read.
- The chat stays open for seven days after the trade ends (settled, resolved, cancelled, refunded or dropped), counted from `completedAt`, or from the last update for a dropped trade, which has none. Then the service refuses new messages and the history stays readable. Late payment questions, a missing receipt or a thank-you still have a place. After a dispute the arbiter keeps the trade key, so messages sent after the verdict are readable by the arbiter too.
- The service relays and stores ciphertext only. It can read a chat only after a party opens a dispute.

### Who reads a trade

A trade record links two identities to an amount, a fiat sum, payout addresses and, in a dispute, a reason in plain text. The service sends the whole record only to:

- the buyer and the seller, recognised by their session token (section 1), never by a parameter;
- the admin, with the admin token: the arbiter console lists open disputes with `GET /api/admin/trades?status=Disputed`.

Everyone else gets the **public view** (`src/server/tradeViews.ts`), marked `public: true`. It keeps the state, the asset and amount, the arbiter key, the escrow address, the deposit and settlement transactions, and the times of each step: what the chain shows anyway. It leaves out identities, keys and payout addresses, the offer, the price and fiat amount, the payment details, who opened a dispute and why, and the verdict's reason. A field added to the record stays out of the public view until it is added there.

- `GET /api/trades?identity=` lists that identity's trades, whole, and needs its session token.
- `GET /api/trades` without `identity` returns one page of public views, newest change first (`limit` up to 100, default 20; `cursor` from the previous answer's `nextCursor`), and `stats` over every trade: how many ended with the coins going to the buyer, and the BCH they moved.
- `GET /api/trades/:id` and the answers of the trade actions follow the same rule. A request with a wrong admin token is refused rather than answered as a visitor.
- No HTTP answer carries the chat key a party handed to the arbiter. Only the service uses it.

Settling still puts the payout addresses on the chain, where anyone can follow the escrow. What the public view avoids is the service adding, on top of that, who the two people are, what they paid in fiat and why they disagreed.

### Notifications

The service tells a party when a trade waits for them, also with Campfire closed, through Web Push (`src/server/push.ts`, `public/sw.js`). It is optional and follows the bell in the footer: with alerts on and the browser's permission, the browser subscribes at its own push service and sends the subscription to `POST /api/push/subscriptions` with the session token. The service stores the endpoint, the two encryption keys and the language under the identity; no email or phone number. `DELETE` on the same path removes it, and so does a push service that answers that the subscription is gone.

- **Events.** The offer was taken (to the publisher), the price moved and needs confirming (to the taker), the new price was confirmed (to the publisher), the request was accepted or declined (to the taker), the coins were locked (to the buyer), the payment was marked as sent (to the seller), a dispute was opened (to the other party), the arbiter decided (to both), the coins were released (to the buyer) or returned (to the seller), and a new chat message (to the other party, at most one a minute per trade).
- **Content.** Each notification is encrypted for the subscribing browser (RFC 8291), so the push service only sees that something arrived and when. It names the amount, the asset and the fiat currency, and links to the trade. It never carries the other party's identity, the payment details or the chat.
- **Endpoints.** The service sends a request to the endpoint the browser gave, so only the push services of the browsers are accepted (Google, Mozilla, Apple, Microsoft), never an arbitrary URL. One identity keeps at most ten browsers.
- **Keys.** The service identifies itself to the push services with a VAPID key pair (RFC 8292) in `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT`. Without them push is off and the app only polls while it is open.
- **Open tabs.** The service worker also tells the open tabs that a notification arrived, and they read the trades again. A browser with push therefore does not poll while nobody is using the page: the other party's action is what updates it. A browser without push polls while there is a trade in progress or an open offer to wait for, and for up to thirty minutes after the last input, then only every ten minutes for a trade in progress in a visible tab.
- **iPhone and iPad.** Safari offers push only to a site added to the Home Screen, so the app ships a web app manifest and tells those visitors how to add it.

## 7. Sequence diagrams

### 7.1 Happy path

```mermaid
sequenceDiagram
    actor S as Seller
    participant W as Service
    participant C as BCH chain
    actor B as Buyer
    S->>C: Offer transaction (OP_RETURN + marker)
    S->>W: Offer JSON
    B->>W: Take offer (amount, keys)
    W-->>B: Signed price quote
    W->>S: Pending: accept trade
    S->>W: Accept (keys, encrypted payment details)
    S->>C: Fund escrow
    W->>B: Deposit checked, payment details
    B-->>S: Fiat payment (off-chain)
    B->>W: Mark as paid
    W->>S: Pending: release
    S->>C: release (pays buyer)
    W->>B: Trade complete
```

### 7.2 Dispute

```mermaid
sequenceDiagram
    actor S as Seller
    participant W as Service
    participant A as Arbiter
    participant C as BCH chain
    actor B as Buyer
    Note over S,B: Escrow funded, buyer marked as paid
    B->>W: Open dispute (keys, evidence)
    W->>A: Trade terms, payment details, chat, evidence
    A->>A: Verify quote, review
    A->>W: Signed verdict (tradeId + 0x01)
    W->>C: arbitrate (pays buyer)
    W->>S: Verdict
    W->>B: Verdict
```

### 7.3 Expiry

```mermaid
sequenceDiagram
    actor S as Seller
    participant W as Service
    participant A as Arbiter
    participant C as BCH chain
    actor B as Buyer
    S->>C: Fund escrow
    Note over B: Buyer never marks as paid
    W->>A: Payment window ended, not marked as paid
    A->>W: Signed verdict (tradeId + 0x02)
    W->>C: arbitrate (pays seller)
    Note over S,C: If the service and arbiter are gone
    S->>C: refund, after refundTime (pays seller)
```

## 8. The retired demo seller

Until December 2026 the service ran a demo seller: a bot with its own small balance that sold BCH and PUSD through the real contract, with a made-up payment method, `simulated`, so a visitor could finish a trade without paying anyone. It has been removed. What remains of it in the service:

- Its offers, and buy offers that named `simulated`, are shown as closed and cannot be taken.
- An offer that names `simulated` is refused, so the service never pays to publish one.
- Its trades are marked in the service's records. They are left out of every list, of the totals and of reputation, because their fiat payment never happened. A direct link to one still opens it.

## 9. Not built yet

- Chain-scanning indexer. The service records only offers and trades created through its own interface. The on-chain format already allows any indexer to rebuild the offer list.
- Pinning offer documents to public IPFS.
- Recovery of in-progress trades by a third-party indexer.
- Buyer deposit against malicious takes.
- Split verdicts (the arbiter can only choose one party).
- Reputation beyond the completed-trades counter (ratings, volume, distinct counterparties, resistance to self-trading).
- Privacy tools beyond one address per use.
- XO template.
- A market of independent arbiters and oracles (the format supports it; no interface for it).
- Chipnet deployment.
