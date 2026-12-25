# Campfire arbitration policy

Status: **draft** · Last updated: 2026-12-01

This policy applies to trades whose offer names the Campfire arbiter key. An offer can name any other arbiter (see [protocol, section 1](protocol.md#1-actors)); that arbiter sets their own rules. By taking or accepting an offer that names Campfire, both parties accept this policy.

The `arbitrate` path of the escrow contract is covered by the contract tests but has not yet run on mainnet. Response times below are the arbiter's practice, not something the software enforces.

## 1. What the arbiter can and cannot do

The arbiter signs a verdict over `tradeId ‖ verdict`. Anyone can broadcast it, and the contract then pays the whole escrow to one party. That is all the arbiter can do.

- **One party, the whole amount.** The verdict pays either the buyer or the seller. The contract cannot split the escrow, and no path pays a third address, the arbiter included.
- **No fiat.** The arbiter cannot move, freeze or return fiat money. When a case would be fair only if someone returned a fiat payment, the arbiter can ask for it, but cannot make it happen.
- **Fees stay paid.** The arbiter and oracle fees are outputs of the funding transaction ([protocol, section 5.1](protocol.md#51-service-fees)). No verdict returns them.
- **Nothing after the escrow is spent.** Once the seller releases, the buyer cancels or anyone broadcasts a refund, the trade is over. A chargeback that arrives later cannot be arbitrated.
- **Final.** A verdict cannot be changed once it is signed.

## 2. The timeline every party should know

| Moment | What happens | Source |
| --- | --- | --- |
| Payment window (set in the offer, 60 minutes by default) | The buyer pays and marks the trade as paid. | Offer |
| Window ends and the buyer has **not** marked the trade as paid | The seller wins automatically: the arbiter issues a verdict for the seller. | Protocol, section 2 |
| Any time after funding | Either party can open a dispute. | Protocol, section 2 |
| During a dispute | The seller can still release and the buyer can still cancel. A settlement by agreement always wins over a verdict. | Protocol, section 2 |
| `refundTime` (acceptance plus 14 days by default, 7 to 30) | Anyone can return the escrow to the seller. A dispute with no verdict by then is lost by the buyer. | Protocol, section 2 |

**For buyers:** mark the trade as paid as soon as you pay, inside the window. If you paid and the seller does not release, open the dispute right away, not days later.

## 3. Opening a dispute

The party who opens a dispute picks a reason and hands the arbiter the keys to the chat and to the payment details. The arbiter can then read the whole trade chat and the account the buyer was given. Until then the arbiter cannot read either.

- **Only the Campfire chat counts.** It is end-to-end encrypted and every message is signed with the sender's session key, so the arbiter knows who wrote each one. Conversations in other apps are not evidence.
- **Evidence goes in the chat.** The chat takes images (JPEG, PNG or WebP). Send receipts there, not anywhere else.
- **Keep talking.** Answer the arbiter's questions in the same chat.

## 4. What the arbiter checks before deciding

The arbiter console rebuilds these from the trade terms and the blockchain:

1. **The escrow matches the terms.** If the contract rebuilt from the terms is not the one the service reports, the arbiter does not decide the trade.
2. **The deposit is in the escrow.** Without it, a verdict cannot pay anything.
3. **The price.** On a market-price offer, the oracle's quote is signed by the oracle the offer names.
4. **The fiat amount.** The amount owed is the trade's `fiatAmount`. On a sell offer it includes the buyer's share of the fees. Paying the price without the fees is a partial payment.
5. **The payment details.** On a buy offer, the seller signs the payment details they give the buyer. Payment to an account the seller did not sign was not payment to the seller. On a sell offer they carry no signature: the service recorded them when the seller accepted. The console says which party's key opened them. A false key could show other details, so when only one party handed over a key, or the two keys open different texts, the arbiter asks both in the chat which account it was.

## 5. The question and the burden of proof

Almost every dispute comes down to one question:

> Did the buyer pay the full `fiatAmount`, to the account in the payment details, inside the payment window, from an account in their own name?

**The buyer must prove the payment.** A seller cannot prove that money did not arrive, but a buyer can show that it left. When the buyer gives solid evidence and the seller gives none, the arbiter decides for the buyer.

## 6. Evidence

### What to send

**Buyer:**

- A receipt that shows the date, time, exact amount, the destination account and the transaction or operation number.
- The full name of the account holder who paid.

**Seller:**

- The list of incoming movements of the receiving account for the dates of the trade.

### Fresh evidence on request

A ready-made screenshot is easy to fake. When the evidence is in doubt, the arbiter sends a short code in the chat and asks for a **photo** (not a screenshot) of the phone or computer showing the transaction in the bank or app, next to a paper with that code written on it. This proves the evidence was produced after the request, inside the real app.

### What does not count

- Messages from other apps.
- Edited images or receipts that do not match the terms.
- Promises to pay later.

## 7. Response times

These are the arbiter's practice:

- The arbiter aims to look at a new dispute within **24 hours**.
- Each party has **24 hours** to answer each request. A party who does not answer loses on that point.
- When `refundTime` is close, the arbiter shortens these times and may decide on the evidence already in the chat.

## 8. Common cases

| Case | Usual verdict |
| --- | --- |
| The buyer proves full payment to the right account; the seller does not answer or gives no evidence | Buyer |
| The buyer cannot show a real payment | Seller |
| The buyer did not mark the trade as paid inside the window | Seller (automatic) |
| The buyer paid an account other than the one in the payment details | Seller |
| Partial payment | The arbiter asks the buyer to complete the payment or the seller to return what arrived. If neither happens, the seller, because the buyer did not pay the full amount. |
| Late payment that did arrive | Buyer, if the seller received it and still does not release |
| Payment from an account whose holder is not the buyer | Seller. Third-party payments are a common fraud: someone tricks a victim into paying the seller, then takes the coins. The arbiter asks the seller to return that payment to its sender but cannot make it happen. |
| The seller received the money and denies it | Buyer, when the buyer's evidence holds up under the fresh-evidence check and the seller's does not |

## 9. Payment methods

| Method | Identifier to show | Notes |
| --- | --- | --- |
| Alias transfer (CVU), Argentina | Operation number; the transaction ID if the receipt shows one | Instant and final. The receipt names the holder of the paying account. |
| Bank transfer (CBU), Argentina | Operation number; the transaction ID if the receipt shows one | Same as above. |
| Zelle | Confirmation number | Usually final once sent. |
| Bank transfer (ACH), United States | Trace or reference number | It can take days to settle and can be returned afterwards. |
| Bank transfer (SEPA), euro area | End-to-end reference or transaction ID | Show the transfer as completed, not as scheduled. A standard transfer can take one business day; an instant one takes seconds. |
| Bizum, MB WAY, Satispay | Operation number or transaction ID | Show the payment as completed. |
| Wise | Transfer number | Show the transfer as completed, not as scheduled. |
| Revolut | Transaction reference | Show the transfer as completed. |
| Cash App, Venmo, PayPal | Transaction ID | **Reversible.** The payer can claw the payment back after the coins are released. Campfire warns sellers who accept them; the risk is the seller's. |
| Apple Cash, Chime | Transaction ID or confirmation | Show the payment as completed. |

Other methods typed into an offer follow the same rule: the buyer shows an identifier the seller can find in their own account.

## 10. The arbiter's own conduct

- **No conflicts of interest.** The arbiter does not decide a trade in which they are a party or know a party personally. Until independent arbiters exist, such a trade stays unresolved and its parties should settle it with `release` or `cancel`.
- **A reason for every verdict.** The arbiter writes the reason with each verdict, so similar cases get the same decision.
- **Privacy.** Evidence contains names, account numbers and movements. The arbiter does not share it, keeps only what the decision needs, and deletes it once the trade is over.
- **Uncertainty.** The arbiter cannot check a bank, only judge which account of events is more credible. Small amounts limit the cost of a wrong decision.

## 11. If the arbiter is gone

The arbiter is not needed for the funds to move. `release` and `cancel` still work, so the parties can settle by agreement. If they do not agree, `refund` returns the funds to the seller at `refundTime`.

## 12. Not built yet

- **Verifiable payment receipts.** Today a receipt is an image, and the arbiter judges whether it is credible. Ways to check a payment cryptographically, such as the DKIM signature of a bank's notification email or a proof that a page came from the bank's server, are being studied. None is part of Campfire.
- **Independent arbiters.** The protocol allows them; Campfire is the only one today.
- **The buyer's name.** Campfire does not know who the buyer is. A seller who wants to rule out third-party payments should ask the buyer's full name in the chat before the buyer pays.
