# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Primary: a first-time buyer paying in local fiat money.** Someone who wants their first BCH or PUSD, often without ever having used a cryptocurrency. They arrive with an intent («I want to buy BCH»), pay the counterparty outside the app by bank transfer or similar, and expect a short, clear path with words from everyday life.
- **Secondary: the seller who brings liquidity.** Locks BCH or PUSD in escrow, confirms the fiat arrived, and releases. Publishing offers is free to reward this role.
- Arbiters and oracles are roles of the protocol, not a confirmed audience of the app. Campfire's service is the default for both today.

## Product Purpose

Campfire is a peer-to-peer, non-custodial exchange of BCH and PUSD for fiat money. Sellers lock coins in a CashScript escrow, buyers pay in fiat outside the app, and the seller releases. In a dispute an arbiter picks between buyer and seller by signing a decision, never a transaction, and never holds funds. It was built by Leo and Aye Anto, first for BCH BLAZE 2026, and continues as a real product on Bitcoin Cash mainnet.

Success: a newcomer completes a real trade with their own wallet without having to understand the chain, and anyone can verify on-chain what happened.

## Positioning

The offers and the escrow live on Bitcoin Cash, not on a company's servers. The website is one way in; the protocol (contract, offer format, trade states) is open and specified in `docs/protocol.md`, and an offer names its arbiter and oracle by public key so others can build clients or run arbiters. Trading means connecting your own wallet, so a newcomer starts with self-custody. A neighboring product that holds funds or keeps offers in its own database could not truthfully claim this.

## Operating Context

- Sign-in is WizardConnect only, with the connect button at the top right. The wallet signs a challenge transaction that is never broadcast; Campfire sees public keys only.
- The app can be browsed without a wallet and used with one. It opens with one click, with no registration or install.
- Taking an offer needs no signature and a buyer needs no BCH: the escrow pays its own network fee.
- The buyer pays once the deposit is checked in the buyer's browser: up to 50 USD, several independent nodes have it (about 10 seconds); above that, it is in a block (about 10 minutes on average). Never call a deposit safe before a block: say how many nodes have it and that a small risk remains. Double-spend proofs do not cover the signatures WizardConnect wallets make.
- Payment details are encrypted for the counterparty of each trade; the chat is end-to-end encrypted and signed, and the arbiter can read it only after a party opens a dispute. Each trade uses a fresh key and address.
- Fees are paid by whoever takes the offer: 0.5% to the arbiter and, on market-price offers, 0.5% to the price oracle, fixed when the trade is requested.
- Prices follow the market with a margin above or below it, or are fixed.

## Capabilities and Constraints

- Assets: BCH and PUSD (a dollar CashToken), with the same contract. The contract is designed to accept any CashToken. Each offer is marked by an NFT of the Campfire offer category, minted by a keyless covenant (`CampfireOfferMinter`).
- Amounts in the UI are shown in BCH, never in sats.
- The app is in English and Spanish.
- Stack in place: Vite, React 19, React Router, TypeScript, plain CSS; CashScript and libauth; a Node/Postgres service under `api/` and `src/server`, deployed on Vercel.
- Contract paths exercised on mainnet: publish, fund, `release`, `cancel`. Not yet run on mainnet: `arbitrate`, `refund` and closing an offer. Those must not be presented as proven.
- Known limits, to be stated honestly: identity is a hash of the wallet's public key; reputation is a count of completed trades kept by the service and can be inflated with a second wallet; the service stores two extended public keys per connected wallet. Portable identity, fuller reputation, independent arbiters and choosing your own name are roadmap, not built.
- Undecided: anything beyond the public roadmap.

## Brand Commitments

- Name: Campfire (the repository folder is `CashSwap`).
- Interface copy is in English, written as it ships in the design handoff.
- A person's identity is shown as a generated name such as «Quiet Cedar», never as the raw hash.
- Real and simulated are never confused: what is on mainnet is marked as such and links to an explorer; anything simulated is labelled as simulated, even when technical details are collapsed.
- The button says whether it opens the wallet: actions that sign are labelled as signing in the wallet, the rest say no signature is needed.

## Evidence on Hand

- Real mainnet transactions for publish, fund, `release` and `cancel`, listed in `README.md` and on the in-app transparency page (`src/web/proof.ts`), each linked to the code that builds it.
- A written protocol in `docs/protocol.md` and contracts with tests in `contracts/`.
- Absences future work must not fabricate: no customer testimonials, no user counts, no press, no audited-contract claim, and no mainnet proof for `arbitrate` or `refund`.

## Product Principles

1. **A newcomer is welcomed first.** Enter by intent, one decision and one primary action per screen, everyday words. Technical detail (escrow address, transactions, keys) is folded under on-chain details but never hidden from those who look for it.
2. **Verifiable beats claimed.** Anything stated about money or state links to the chain when it can; when it cannot be proven, say so plainly.
3. **Real and simulated never blur.** A mock presented as real costs the whole product its credibility.
4. **Non-custodial in every flow.** No screen, copy or feature implies Campfire or the arbiter can hold or move a user's funds.
5. **Honest about the rest.** Limits of identity, reputation and privacy are stated where the user decides, not buried.

## Accessibility & Inclusion

No product-specific standard was set. Because many users are new to crypto and may use phones and low-end connections, the interface has to work in English and Spanish, in light and dark themes, and from a single column on narrow screens.
