// Development-only gallery of the trade steps as planned: every screen of the buyer's and the seller's path, drawn
// with the step components and sample values, so each can be measured against a 375 × 667 viewport without a
// wallet, in English and in Spanish (?lang=es). The route exists only on the dev server (see App.tsx); it is never
// part of the deployed app. Sample values only: no trade, address or transaction here is real.
//
// Lines the app already has come from the messages (m.*). Lines the plan proposes and the app does not have yet are
// in COPY below, in both languages, so a Spanish screen is measured with Spanish lengths. They are proposals, not
// shipped copy.

import { useEffect, useLayoutEffect, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { Button } from '../components/Button';
import { CopyButton } from '../components/CopyButton';
import { noWalletNote } from '../components/NoWalletNote';
import { HashLink } from '../components/Provenance';
import { Notice } from '../components/States';
import { Countdown } from '../components/Timeline';
import { StatusLine, StepCard, StepTag } from '../components/steps/StepCard';
import { ProblemButton, StepLayout, SupportPanel } from '../components/steps/Support';
import { useLang, useMessages } from '../lang';
import type { Trade, TradeState } from '../api';
import { TradeViewPreview } from './TradePage';
import type { Lang, Messages } from '../messages';

const SAMPLE_TRADE_ID = 'dev0000000000000000000000000000a1';
const SAMPLE_TX = '4f1c9a0000000000000000000000000000000000000000000000000000e07b';
const NAME = 'Merry Cedar';

// Sample figures, formatted as each language writes them.
const N = {
  en: { pay: '19,209.74 ARS', bch: '0.05 BCH', lock: '0.0502 BCH', fee: '190.20 ARS', feeBch: '0.0005 BCH', range: '19,209.74 – 192,097.39 ARS', price: '384,194.77 ARS' },
  es: { pay: '19.209,74 ARS', bch: '0,05 BCH', lock: '0,0502 BCH', fee: '190,20 ARS', feeBch: '0,0005 BCH', range: '19.209,74 – 192.097,39 ARS', price: '384.194,77 ARS' },
};

const COPY = {
  en: {
    pick: 'Screen',
    buyFrom: `Buy BCH from ${NAME} · 9 trades`,
    howMuch: 'How much do you want to pay?',
    rate: (price: string) => `1 BCH = ${price} · market +2.5%`,
    payOnlyLocked: 'You pay only once the BCH is locked for you',
    feeShort: (fee: string) => `Includes the 1% service fee (${fee})`,
    methods: 'Alias transfer · Bank transfer (CBU) · 30 min to pay',
    offerTag: 'Offer on mainnet',
    nothingOnChain: 'Nothing locked yet',
    onChain: 'Real escrow on mainnet',
    waitingFor: `Waiting for ${NAME}`,
    yourTurn: 'Your turn',
    hourToAccept: 'The seller has an hour to accept',
    forPay: (pay: string) => `for ${pay}`,
    nothingCharged: 'Nothing is charged yet',
    left: 'left',
    backToOffers: 'Back to offers',
    withdraw: 'Withdraw request',
    sellerLocking: 'The seller is locking the BCH',
    dontPayYet: 'Don’t pay yet',
    sendTo: `Send the payment to ${NAME}`,
    forCoins: (bch: string) => `for ${bch}`,
    lockedChecked: 'Locked for you · checked',
    checking: 'Checking the lock…',
    toPay: 'to pay',
    method: 'Method',
    alias: 'Alias',
    holder: 'Holder',
    aliasTransfer: 'Alias transfer',
    cbuTransfer: 'Bank transfer (CBU)',
    didYouSend: (pay: string) => `Did you send ${pay}?`,
    yesSent: 'Yes, I sent it',
    notYet: 'Not yet',
    sellerChecking: 'The seller is checking their bank',
    comesWhenReleased: 'comes to your wallet when they release',
    stillLocked: 'Still locked for you',
    markedAt: (pay: string) => `You marked ${pay} as sent at 14:21. If the seller doesn’t release, ask the arbiter.`,
    arbiterDecides: 'The arbiter decides',
    arbiterReviewing: 'The arbiter is reviewing the trade',
    lockedUntilDecided: 'stays locked until they decide',
    arbiterReads: 'The arbiter can now read the chat',
    disputeOpened: 'You opened a dispute at 15:02. The arbiter decides for you or the seller, and never holds the BCH.',
    done: 'Done',
    received: (bch: string) => `You received ${bch}`,
    inWallet: 'In your wallet',
    seeTrades: 'See my trades',
    releaseTx: 'Release transaction',
    wantsToBuy: (bch: string) => `${NAME} wants to buy ${bch}`,
    youReceive: 'what you receive · 2.5% above market',
    nothingMoves: 'Nothing moves until you lock',
    toAccept: 'to accept',
    continue: 'Continue',
    decline: 'Decline',
    record: `${NAME} · 9 completed trades · 2 with you`,
    back: 'Back',
    howPaid: 'How do you get paid?',
    encrypted: 'Encrypted for the buyer',
    asBank: 'As your bank shows it',
    cbu: 'CBU (22 digits)',
    lockTitle: 'Lock the BCH for this trade',
    leavesWallet: 'leaves your wallet into the contract',
    onlyYouOrBuyer: 'Only you or the buyer can receive it',
    forBuyer: 'For the buyer',
    serviceFees: 'Service fees',
    feesPaidBack: (fee: string) => `${fee} to the arbiter, paid back by the buyer`,
    closingBudget: 'Closing fee',
    acceptAndLock: (bch: string) => `Accept and lock ${bch}`,
    buyerSending: 'The buyer is sending the payment',
    toAlias: 'to your alias my.alias.mp',
    lockedOnly: 'Locked · only the buyer or you can receive it',
    dontRelease: 'Don’t release before the money is in your account.',
    buyerSaysPaid: 'The buyer says they paid',
    notReceived: 'Not received?',
    releaseTitle: (bch: string) => `Release ${bch} to ${NAME}`,
    forReceived: (pay: string) => `for the ${pay} you received`,
    cantComeBack: 'Once released, the BCH can’t come back',
    sold: (bch: string) => `You sold ${bch}`,
    inBank: 'in your bank account',
    buyerGot: 'The buyer received the BCH',
    mismatch: 'Don’t pay: the deposit doesn’t match',
    dontPayTitle: 'Don’t pay yet',
    mismatchBody: 'Your browser rebuilt the contract from the offer’s terms and the deposit isn’t in it. Ask the arbiter or wait.',
    askArbiter: 'Ask the arbiter',
    arbiterNote: 'The arbiter reads the chat and decides who gets the BCH. They never hold it.',
    cancel: 'Cancel the trade',
    cancelSigns: 'Signs in your wallet. Returns the BCH to the seller.',
    cancelNote: 'Only if you did not pay, or the money came back to you.',
    chatNote: 'Messages are end-to-end encrypted. The arbiter reads them only in a dispute.',
    chatSample: 'Hi! The alias is right, send whenever you can.',
    started: 'Started',
    startedAt: 'Today 13:58',
    locked: 'Locked',
    price: 'Price',
    fees: 'Fees',
    arbiter: 'Arbiter',
    exactAmount: (pay: string) => `I received exactly ${pay}`,
  },
  es: {
    pick: 'Pantalla',
    buyFrom: `Compra BCH a ${NAME} · 9 operaciones`,
    howMuch: '¿Cuánto quieres pagar?',
    rate: (price: string) => `1 BCH = ${price} · mercado +2,5 %`,
    payOnlyLocked: 'Pagas solo cuando los BCH están bloqueados para ti',
    feeShort: (fee: string) => `Incluye la comisión del servicio del 1 % (${fee})`,
    methods: 'Transferencia por alias · Transferencia bancaria (CBU) · 30 min para pagar',
    offerTag: 'Oferta en mainnet',
    nothingOnChain: 'Nada bloqueado aún',
    onChain: 'Garantía real en mainnet',
    waitingFor: `Esperando a ${NAME}`,
    yourTurn: 'Tu turno',
    hourToAccept: 'El vendedor tiene una hora para aceptar',
    forPay: (pay: string) => `por ${pay}`,
    nothingCharged: 'Todavía no se cobra nada',
    left: 'restantes',
    backToOffers: 'Volver a las ofertas',
    withdraw: 'Retirar la solicitud',
    sellerLocking: 'El vendedor está bloqueando los BCH',
    dontPayYet: 'Todavía no pagues',
    sendTo: `Envía el pago a ${NAME}`,
    forCoins: (bch: string) => `por ${bch}`,
    lockedChecked: 'Bloqueados para ti · revisado',
    checking: 'Revisando el bloqueo…',
    toPay: 'para pagar',
    method: 'Método',
    alias: 'Alias',
    holder: 'Titular',
    aliasTransfer: 'Transferencia por alias',
    cbuTransfer: 'Transferencia bancaria (CBU)',
    didYouSend: (pay: string) => `¿Enviaste ${pay}?`,
    yesSent: 'Sí, ya lo envié',
    notYet: 'Todavía no',
    sellerChecking: 'El vendedor está revisando su banco',
    comesWhenReleased: 'llegan a tu billetera cuando los libere',
    stillLocked: 'Siguen bloqueados para ti',
    markedAt: (pay: string) => `Marcaste ${pay} como enviado a las 14:21. Si el vendedor no libera, pide al árbitro.`,
    arbiterDecides: 'Decide el árbitro',
    arbiterReviewing: 'El árbitro está revisando la operación',
    lockedUntilDecided: 'siguen bloqueados hasta que decida',
    arbiterReads: 'El árbitro ya puede leer el chat',
    disputeOpened: 'Abriste una disputa a las 15:02. El árbitro decide a tu favor o a favor del vendedor, y nunca guarda los BCH.',
    done: 'Listo',
    received: (bch: string) => `Recibiste ${bch}`,
    inWallet: 'En tu billetera',
    seeTrades: 'Ver mis operaciones',
    releaseTx: 'Transacción de liberación',
    wantsToBuy: (bch: string) => `${NAME} quiere comprarte ${bch}`,
    youReceive: 'lo que recibes · 2,5 % sobre el mercado',
    nothingMoves: 'Nada se mueve hasta que bloquees',
    toAccept: 'para aceptar',
    continue: 'Continuar',
    decline: 'Rechazar',
    record: `${NAME} · 9 operaciones completadas · 2 contigo`,
    back: 'Atrás',
    howPaid: '¿Cómo te pagan?',
    encrypted: 'Cifrado para el comprador',
    asBank: 'Como lo muestra tu banco',
    cbu: 'CBU (22 dígitos)',
    lockTitle: 'Bloquea los BCH para esta operación',
    leavesWallet: 'salen de tu billetera al contrato',
    onlyYouOrBuyer: 'Solo tú o el comprador pueden recibirlos',
    forBuyer: 'Para el comprador',
    serviceFees: 'Comisiones',
    feesPaidBack: (fee: string) => `${fee} al árbitro, te las devuelve el comprador`,
    closingBudget: 'Comisión de cierre',
    acceptAndLock: (bch: string) => `Aceptar y bloquear ${bch}`,
    buyerSending: 'El comprador está enviando el pago',
    toAlias: 'a tu alias my.alias.mp',
    lockedOnly: 'Bloqueado · solo el comprador o tú pueden recibirlo',
    dontRelease: 'No liberes antes de que el dinero esté en tu cuenta.',
    buyerSaysPaid: 'El comprador dice que pagó',
    notReceived: '¿No te llegó?',
    releaseTitle: (bch: string) => `Libera ${bch} a ${NAME}`,
    forReceived: (pay: string) => `por los ${pay} que recibiste`,
    cantComeBack: 'Una vez liberados, los BCH no vuelven',
    sold: (bch: string) => `Vendiste ${bch}`,
    inBank: 'en tu cuenta bancaria',
    buyerGot: 'El comprador recibió los BCH',
    mismatch: 'No pagues: el depósito no coincide',
    dontPayTitle: 'Todavía no pagues',
    mismatchBody: 'Tu navegador reconstruyó el contrato con las condiciones de la oferta y el depósito no está en él. Pide al árbitro o espera.',
    askArbiter: 'Pedir al árbitro',
    arbiterNote: 'El árbitro lee el chat y decide quién recibe los BCH. Nunca los guarda.',
    cancel: 'Cancelar la operación',
    cancelSigns: 'Se firma en tu billetera. Devuelve los BCH al vendedor.',
    cancelNote: 'Solo si no pagaste, o si el dinero volvió a ti.',
    chatNote: 'Los mensajes están cifrados de punta a punta. El árbitro los lee solo en una disputa.',
    chatSample: '¡Hola! El alias es correcto, envía cuando puedas.',
    started: 'Inicio',
    startedAt: 'Hoy 13:58',
    locked: 'Bloqueo',
    price: 'Precio',
    fees: 'Comisiones',
    arbiter: 'Árbitro',
    exactAmount: (pay: string) => `Recibí exactamente ${pay}`,
  },
} satisfies Record<Lang, Record<string, unknown>>;

type Copy = (typeof COPY)['en'];
interface Ctx {
  c: Copy;
  n: (typeof N)['en'];
  m: Messages;
}

function useDeadline(secondsLeft: number) {
  const [deadline] = useState(() => Math.floor(Date.now() / 1000) + secondsLeft);
  return deadline;
}

function Left({ seconds, window, label }: { seconds: number; window: number; label: string }) {
  const deadline = useDeadline(seconds);
  return (
    <>
      <Countdown deadline={deadline} windowSec={window} size="sm" />
      <span>{label}</span>
    </>
  );
}

function Problem({ c, label }: { c: Copy; label?: string }) {
  return (
    <ProblemButton label={label}>
      <div className="cf-stack">
        <div className="cf-stack" data-gap="2">
          <Button block variant="arbiter">
            {c.askArbiter}
          </Button>
          <p className="cf-small cf-muted">{c.arbiterNote}</p>
        </div>
        <div className="cf-stack" data-gap="2">
          <Button block variant="danger" signs={c.cancelSigns}>
            {c.cancel}
          </Button>
          <p className="cf-small cf-muted">{c.cancelNote}</p>
        </div>
      </div>
    </ProblemButton>
  );
}

function Support({ c, n }: Ctx) {
  const chat = (
    <div className="cf-stack" data-gap="3">
      <p className="cf-small cf-muted">{c.chatNote}</p>
      <p className="cf-small">
        <strong>{NAME}</strong> · 14:02
        <br />
        {c.chatSample}
      </p>
    </div>
  );
  const details = (
    <dl className="cf-dl">
      <dt>{c.started}</dt>
      <dd>{c.startedAt}</dd>
      <dt>{c.locked}</dt>
      <dd>
        <HashLink value={SAMPLE_TX} kind="transaction" />
      </dd>
      <dt>{c.price}</dt>
      <dd>{c.rate(n.price)}</dd>
      <dt>{c.fees}</dt>
      <dd>{c.feeShort(n.fee)}</dd>
      <dt>{c.arbiter}</dt>
      <dd>Campfire</dd>
    </dl>
  );
  return <SupportPanel chat={chat} details={details} unread={1} />;
}

function PaymentDetails({ c }: { c: Copy }) {
  return (
    <dl className="cf-dl">
      <dt>{c.method}</dt>
      <dd>{c.aliasTransfer}</dd>
      <dt>{c.alias}</dt>
      <dd className="cf-row" data-between>
        <span className="cf-mono">merry.cedar.mp</span>
        <CopyButton value="merry.cedar.mp" />
      </dd>
      <dt>{c.holder}</dt>
      <dd>{NAME}</dd>
    </dl>
  );
}

function ReleaseChecks({ ctx, onChange }: { ctx: Ctx; onChange: (all: boolean) => void }) {
  const [ticked, setTicked] = useState([false, false]);
  useEffect(() => onChange(ticked.every(Boolean)), [ticked, onChange]);
  const labels = [ctx.m.seller.checkBankApp, ctx.c.exactAmount(ctx.n.pay)];
  return (
    <div className="cf-stack" data-gap="2">
      {labels.map((label, i) => (
        <label key={label} className="s-tick">
          <input type="checkbox" checked={ticked[i]} onChange={(e) => setTicked(ticked.map((v, j) => (j === i ? e.target.checked : v)))} />
          <span>{label}</span>
        </label>
      ))}
    </div>
  );
}

/** The take screen, with or without a wallet. */
function Take({ c, n, m, wallet }: Ctx & { wallet: boolean }) {
  return (
    <StepLayout
      card={
        <StepCard
          turn="you"
          turnLabel={c.buyFrom}
          tag={<StepTag kind="chain">{c.offerTag}</StepTag>}
          title={c.howMuch}
          figure={`≈ ${n.bch}`}
          figureNote={c.rate(n.price)}
          status={<StatusLine tone="escrow">{c.payOnlyLocked}</StatusLine>}
          actions={
            wallet ? (
              <Button variant="primary" note={m.tradePage.noSignatureNeeded}>
                {m.take.takeOffer}
              </Button>
            ) : (
              <Button variant="primary" note={noWalletNote}>
                {m.take.connectToTake}
              </Button>
            )
          }
          footer={<span className="cf-small cf-muted">{c.methods}</span>}
        >
          <div className="cf-field">
            <label htmlFor="dev-amount">{m.take.youPay}</label>
            <div className="cf-inputgroup">
              <input id="dev-amount" className="cf-input" inputMode="decimal" defaultValue={n.pay.replace(' ARS', '')} aria-describedby="dev-amount-hint" />
              <span className="cf-addon">ARS</span>
            </div>
            <span className="cf-hint" id="dev-amount-hint">
              {m.take.between(n.range)} · {c.feeShort(n.fee)}
            </span>
          </div>
        </StepCard>
      }
    />
  );
}

/** The pay screen in its states: checked, still checking, a mismatch. The wait for a block is ?trade=Funded&waiting. */
function Pay({ c, n, m, state, ctx }: Ctx & { state: 'ok' | 'checking' | 'mismatch'; ctx: Ctx }) {
  const tone = state === 'ok' ? 'verified' : state === 'mismatch' ? 'danger' : 'attention';
  const line = state === 'ok' ? c.lockedChecked : state === 'mismatch' ? c.mismatch : m.tradePage.checkingDeposit;
  return (
    <StepLayout
      support={<Support {...ctx} />}
      card={
        <StepCard
          rail={{ labels: m.trade.buyerSteps, current: 2 }}
          turn="you"
          turnLabel={c.yourTurn}
          tag={<StepTag kind="chain">{c.onChain}</StepTag>}
          title={c.sendTo}
          figure={n.pay}
          figureNote={c.forCoins(n.bch)}
          status={
            <StatusLine tone={tone} deadline={<Left seconds={1690} window={1800} label={c.toPay} />}>
              {line}
            </StatusLine>
          }
          alert={
            state === 'mismatch' && (
              <Notice tone="danger" title={c.dontPayTitle}>
                {c.mismatchBody}
              </Notice>
            )
          }
          actions={
            <Button variant="primary" disabled={state !== 'ok'} note={m.tradePage.noSignatureNeeded}>
              {m.tradePage.sentPayment}
            </Button>
          }
          footer={<Problem c={c} />}
        >
          {state !== 'mismatch' && <PaymentDetails c={c} />}
        </StepCard>
      }
    />
  );
}

function SellerPayment({ c, m, cbu, ctx }: Ctx & { cbu: boolean; ctx: Ctx }) {
  return (
    <StepLayout
      support={<Support {...ctx} />}
      card={
        <StepCard
          rail={{ labels: m.trade.sellerSteps, current: 0 }}
          turn="you"
          turnLabel={c.yourTurn}
          tag={<StepTag kind="offchain">{c.nothingOnChain}</StepTag>}
          back={{ label: c.back, onClick: () => history.back() }}
          title={c.howPaid}
          status={
            <StatusLine tone="escrow" deadline={<Left seconds={3000} window={3600} label={c.toAccept} />}>
              {c.encrypted}
            </StatusLine>
          }
          actions={<Button variant="primary">{c.continue}</Button>}
        >
          <div className="cf-field">
            <label htmlFor="dev-method">{c.method}</label>
            <select id="dev-method" className="cf-select" defaultValue={cbu ? 'cbu' : 'alias'}>
              <option value="alias">{c.aliasTransfer}</option>
              <option value="cbu">{c.cbuTransfer}</option>
            </select>
          </div>
          <div className="cf-field">
            <label htmlFor="dev-alias">{cbu ? c.cbu : c.alias}</label>
            <input id="dev-alias" className="cf-input" inputMode={cbu ? 'numeric' : undefined} defaultValue={cbu ? '0000003100012345678901' : 'my.alias.mp'} />
          </div>
          <div className="cf-field">
            <label htmlFor="dev-holder">{c.holder}</label>
            <input id="dev-holder" className="cf-input" defaultValue="" placeholder={c.asBank} />
          </div>
        </StepCard>
      }
    />
  );
}

function SellerCheck(ctx: Ctx) {
  const { c, n, m } = ctx;
  const [ready, setReady] = useState(false);
  return (
    <StepLayout
      support={<Support {...ctx} />}
      card={
        <StepCard
          rail={{ labels: m.trade.sellerSteps, current: 3 }}
          turn="you"
          turnLabel={c.yourTurn}
          tag={<StepTag kind="chain">{c.onChain}</StepTag>}
          title={c.buyerSaysPaid}
          figure={n.pay}
          figureNote={c.toAlias}
          status={<StatusLine tone="attention">{m.seller.bankOnly}</StatusLine>}
          actions={
            <Button variant="primary" disabled={!ready}>
              {c.continue}
            </Button>
          }
          footer={<Problem c={c} label={c.notReceived} />}
        >
          <ReleaseChecks ctx={ctx} onChange={setReady} />
        </StepCard>
      }
    />
  );
}

/** `wallet: false` marks a screen seen without a wallet: the taller header, and no bottom nav. */
const SCREENS: Record<string, { name: string; wallet?: false; render: (ctx: Ctx) => ReactNode }> = {
  'buyer-take': { name: 'Buyer · take, with wallet', render: (ctx) => <Take {...ctx} wallet /> },
  'buyer-take-nowallet': { name: 'Buyer · take, no wallet', wallet: false, render: (ctx) => <Take {...ctx} wallet={false} /> },
  'buyer-wait-accept': {
    name: 'Buyer · waiting for accept',
    render: (ctx) => {
      const { c, n, m } = ctx;
      return (
        <StepLayout
          support={<Support {...ctx} />}
          card={
            <StepCard
              rail={{ labels: m.trade.buyerSteps, current: 0 }}
              turn="other"
              turnLabel={c.waitingFor}
              tag={<StepTag kind="offchain">{c.nothingOnChain}</StepTag>}
              title={c.hourToAccept}
              figure={n.bch}
              figureNote={c.forPay(n.pay)}
              status={
                <StatusLine tone="escrow" deadline={<Left seconds={3480} window={3600} label={c.left} />}>
                  {c.nothingCharged}
                </StatusLine>
              }
              actions={<Button to="/offers">{c.backToOffers}</Button>}
              footer={
                <button type="button" className="cf-btn" data-variant="ghost" data-size="sm">
                  {c.withdraw}
                </button>
              }
            />
          }
        />
      );
    },
  },
  'buyer-wait-lock': {
    name: 'Buyer · waiting for lock',
    render: (ctx) => {
      const { c, n, m } = ctx;
      return (
        <StepLayout
          support={<Support {...ctx} />}
          card={
            <StepCard
              rail={{ labels: m.trade.buyerSteps, current: 1 }}
              turn="other"
              turnLabel={c.waitingFor}
              tag={<StepTag kind="offchain">{c.nothingOnChain}</StepTag>}
              title={c.sellerLocking}
              figure={n.bch}
              figureNote={c.forPay(n.pay)}
              status={
                <StatusLine tone="attention" deadline={<Left seconds={1660} window={1800} label={c.left} />}>
                  {c.dontPayYet}
                </StatusLine>
              }
              actions={<Button to="/offers">{c.backToOffers}</Button>}
            />
          }
        />
      );
    },
  },
  'buyer-pay': { name: 'Buyer · pay, checked', render: (ctx) => <Pay {...ctx} ctx={ctx} state="ok" /> },
  'buyer-pay-checking': { name: 'Buyer · pay, checking', render: (ctx) => <Pay {...ctx} ctx={ctx} state="checking" /> },
  'buyer-pay-problem': { name: 'Buyer · pay, mismatch', render: (ctx) => <Pay {...ctx} ctx={ctx} state="mismatch" /> },
  'buyer-pay-confirm': {
    name: 'Buyer · pay, confirm',
    render: (ctx) => {
      const { c, n, m } = ctx;
      return (
        <StepLayout
          support={<Support {...ctx} />}
          card={
            <StepCard
              rail={{ labels: m.trade.buyerSteps, current: 2 }}
              turn="you"
              turnLabel={c.yourTurn}
              tag={<StepTag kind="chain">{c.onChain}</StepTag>}
              title={c.didYouSend(n.pay)}
              status={
                <StatusLine tone="verified" deadline={<Left seconds={1500} window={1800} label={c.toPay} />}>
                  {c.lockedChecked}
                </StatusLine>
              }
              actions={
                <>
                  <Button variant="primary" note={m.tradePage.noSignatureNeeded}>
                    {c.yesSent}
                  </Button>
                  <Button variant="ghost">{c.notYet}</Button>
                </>
              }
            >
              <p>{m.tradePage.confirmPaidBody}</p>
            </StepCard>
          }
        />
      );
    },
  },
  'buyer-wait-release': {
    name: 'Buyer · waiting for release',
    render: (ctx) => {
      const { c, n, m } = ctx;
      return (
        <StepLayout
          support={<Support {...ctx} />}
          card={
            <StepCard
              rail={{ labels: m.trade.buyerSteps, current: 3 }}
              turn="other"
              turnLabel={c.waitingFor}
              tag={<StepTag kind="chain">{c.onChain}</StepTag>}
              title={c.sellerChecking}
              figure={n.bch}
              figureNote={c.comesWhenReleased}
              status={<StatusLine tone="verified">{c.stillLocked}</StatusLine>}
              footer={<Problem c={c} />}
            >
              <p className="cf-muted">{c.markedAt(n.pay)}</p>
            </StepCard>
          }
        />
      );
    },
  },
  'buyer-dispute': {
    name: 'Buyer · dispute',
    render: (ctx) => {
      const { c, n, m } = ctx;
      return (
        <StepLayout
          support={<Support {...ctx} />}
          card={
            <StepCard
              rail={{ labels: m.trade.buyerSteps, current: 3 }}
              turn="arbiter"
              turnLabel={c.arbiterDecides}
              tag={<StepTag kind="chain">{c.onChain}</StepTag>}
              title={c.arbiterReviewing}
              figure={n.bch}
              figureNote={c.lockedUntilDecided}
              status={<StatusLine tone="escrow">{c.arbiterReads}</StatusLine>}
            >
              <p className="cf-muted">{c.disputeOpened}</p>
            </StepCard>
          }
        />
      );
    },
  },
  'buyer-done': {
    name: 'Buyer · done',
    render: (ctx) => {
      const { c, n, m } = ctx;
      return (
        <StepLayout
          support={<Support {...ctx} />}
          card={
            <StepCard
              rail={{ labels: m.trade.buyerSteps, current: 3 }}
              turn="done"
              turnLabel={c.done}
              tag={<StepTag kind="chain">{c.onChain}</StepTag>}
              title={c.received(n.bch)}
              figure={n.bch}
              figureNote={c.forPay(n.pay)}
              status={<StatusLine tone="verified">{c.inWallet}</StatusLine>}
              actions={
                <Button variant="primary" to="/trades">
                  {c.seeTrades}
                </Button>
              }
            >
              <p className="cf-small cf-muted">
                {c.releaseTx} <HashLink value={SAMPLE_TX} kind="transaction" />
              </p>
            </StepCard>
          }
        />
      );
    },
  },
  'seller-review': {
    name: 'Seller · accept, request',
    render: (ctx) => {
      const { c, n, m } = ctx;
      return (
        <StepLayout
          support={<Support {...ctx} />}
          card={
            <StepCard
              rail={{ labels: m.trade.sellerSteps, current: 0 }}
              turn="you"
              turnLabel={c.yourTurn}
              tag={<StepTag kind="offchain">{c.nothingOnChain}</StepTag>}
              title={c.wantsToBuy(n.bch)}
              figure={n.pay}
              figureNote={c.youReceive}
              status={
                <StatusLine tone="escrow" deadline={<Left seconds={3130} window={3600} label={c.toAccept} />}>
                  {c.nothingMoves}
                </StatusLine>
              }
              actions={
                <>
                  <Button variant="primary">{c.continue}</Button>
                  <Button>{c.decline}</Button>
                </>
              }
            >
              <p className="cf-small cf-muted">{c.record}</p>
            </StepCard>
          }
        />
      );
    },
  },
  'seller-payment': { name: 'Seller · accept, alias', render: (ctx) => <SellerPayment {...ctx} ctx={ctx} cbu={false} /> },
  'seller-payment-cbu': { name: 'Seller · accept, CBU', render: (ctx) => <SellerPayment {...ctx} ctx={ctx} cbu /> },
  'seller-lock': {
    name: 'Seller · accept, lock',
    render: (ctx) => {
      const { c, n, m } = ctx;
      return (
        <StepLayout
          support={<Support {...ctx} />}
          card={
            <StepCard
              rail={{ labels: m.trade.sellerSteps, current: 1 }}
              turn="you"
              turnLabel={c.yourTurn}
              tag={<StepTag kind="offchain">{c.nothingOnChain}</StepTag>}
              back={{ label: c.back, onClick: () => history.back() }}
              title={c.lockTitle}
              figure={n.lock}
              figureNote={c.leavesWallet}
              status={
                <StatusLine tone="escrow" deadline={<Left seconds={2900} window={3600} label={c.toAccept} />}>
                  {c.onlyYouOrBuyer}
                </StatusLine>
              }
              actions={
                <Button variant="primary" signs>
                  {c.acceptAndLock(n.lock)}
                </Button>
              }
            >
              <dl className="cf-dl">
                <dt>{c.forBuyer}</dt>
                <dd className="cf-num">{n.bch}</dd>
                <dt>{c.serviceFees}</dt>
                <dd className="cf-num">{c.feesPaidBack(n.feeBch)}</dd>
              </dl>
            </StepCard>
          }
        />
      );
    },
  },
  'seller-wait-pay': {
    name: 'Seller · waiting for payment',
    render: (ctx) => {
      const { c, n, m } = ctx;
      return (
        <StepLayout
          support={<Support {...ctx} />}
          card={
            <StepCard
              rail={{ labels: m.trade.sellerSteps, current: 2 }}
              turn="other"
              turnLabel={c.waitingFor}
              tag={<StepTag kind="chain">{c.onChain}</StepTag>}
              title={c.buyerSending}
              figure={n.pay}
              figureNote={c.toAlias}
              status={
                <StatusLine tone="verified" deadline={<Left seconds={1600} window={1800} label={c.left} />}>
                  {c.lockedOnly}
                </StatusLine>
              }
              footer={<Problem c={c} />}
            >
              <p className="cf-muted">{c.dontRelease}</p>
            </StepCard>
          }
        />
      );
    },
  },
  'seller-check': { name: 'Seller · release, check bank', render: (ctx) => <SellerCheck {...ctx} /> },
  'seller-release': {
    name: 'Seller · release',
    render: (ctx) => {
      const { c, n, m } = ctx;
      return (
        <StepLayout
          support={<Support {...ctx} />}
          card={
            <StepCard
              rail={{ labels: m.trade.sellerSteps, current: 3 }}
              turn="you"
              turnLabel={c.yourTurn}
              tag={<StepTag kind="chain">{c.onChain}</StepTag>}
              back={{ label: c.back, onClick: () => history.back() }}
              title={c.releaseTitle(n.bch)}
              figure={n.bch}
              figureNote={c.forReceived(n.pay)}
              status={<StatusLine tone="attention">{c.cantComeBack}</StatusLine>}
              actions={
                <Button variant="danger" signs>
                  {m.seller.releaseTo(n.bch)}
                </Button>
              }
            />
          }
        />
      );
    },
  },
  'seller-done': {
    name: 'Seller · done',
    render: (ctx) => {
      const { c, n, m } = ctx;
      return (
        <StepLayout
          support={<Support {...ctx} />}
          card={
            <StepCard
              rail={{ labels: m.trade.sellerSteps, current: 3 }}
              turn="done"
              turnLabel={c.done}
              tag={<StepTag kind="chain">{c.onChain}</StepTag>}
              title={c.sold(n.bch)}
              figure={n.pay}
              figureNote={c.inBank}
              status={<StatusLine tone="verified">{c.buyerGot}</StatusLine>}
              actions={
                <Button variant="primary" to="/trades">
                  {c.seeTrades}
                </Button>
              }
            >
              <p className="cf-small cf-muted">
                {c.releaseTx} <HashLink value={SAMPLE_TX} kind="transaction" />
              </p>
            </StepCard>
          }
        />
      );
    },
  },
};

export function DevSteps() {
  const [params, setParams] = useSearchParams();
  const lang = useLang();
  const m = useMessages();
  const ctx: Ctx = { c: COPY[lang], n: N[lang], m };
  const id = params.get('s') ?? 'buyer-pay';
  const screen = SCREENS[id] ?? SCREENS['buyer-pay'];
  // ?trade=Funded draws the buyer's real trade page for a sample trade in that state (TradePage.tsx).
  const real = params.get('trade') as TradeState | null;
  // &checked draws it as if this browser had checked the escrow and seen the deposit in a block; &waiting, before that.
  // &small makes the payment one that several nodes clear, without a block.
  // &as=seller draws the seller's page instead of the buyer's.
  const role = params.get('as') === 'seller' ? 'seller' : 'buyer';
  // &step=confirm opens a sub-step directly, as if the page had been reloaded on it (useSubStep reads it first).
  const step = params.get('step');
  if (real && step) {
    try {
      // The key useSubStep reads: the trade, its state, and the names of the split the step belongs to.
      const split = role === 'buyer' ? 'details|confirm' : real === 'Disputed' ? 'wait|check|release' : step === 'check' || step === 'release' ? 'check|release' : 'review|details|lock';
      sessionStorage.setItem(`campfire.step:${SAMPLE_TRADE_ID}:${real}:${split}`, step);
    } catch {
      // Storage blocked: the page opens on the first sub-step.
    }
  }
  // Keyed on the whole query, so each link is a fresh page and its sub-step is read again.
  if (real) return <TradeViewPreview key={params.toString()} trade={{ ...sampleTrade(real), ...(params.has('small') && { waitsForBlock: false, fundingConfirmations: 0, ...(params.has('waiting') && { fundedAt: Math.floor(Date.now() / 1000) }) }), ...(params.has('waiting') && { payableAt: undefined, paymentDeadline: undefined }) }} checked={params.has('checked')} role={role} />;
  return (
    <main className="s-main" data-steps>
      {screen.render(ctx)}
      <DevBar id={id} wallet={screen.wallet !== false} label={ctx.c.pick} onChange={(s) => setParams({ s })} />
    </main>
  );
}

/**
 * The screen picker and a measure of the budget: does the main button, with the note under it, end above the fold?
 * This page has no wallet, so its header is the visitor's: on a phone that one has a second row of links. A screen
 * seen with a wallet is measured in the frame it really has: the one-row header (76 px) and, under 720 px, the
 * bottom nav (57 px) over the bottom of the page.
 */
const CONNECTED_HEADER = 76;
const BOTTOM_NAV = 57;

function DevBar({ id, wallet, label, onChange }: { id: string; wallet: boolean; label: string; onChange: (id: string) => void }) {
  const [fit, setFit] = useState<string>('');
  useLayoutEffect(() => {
    const measure = () => {
      const button =
        document.querySelector<HTMLElement>('.st-card .cf-btn[data-variant="primary"], .st-card .cf-btn[data-variant="danger"]') ??
        document.querySelector<HTMLElement>('.st-card .st-actions .cf-btn, .st-card .st-head');
      if (!button) return setFit('');
      const block = button.closest<HTMLElement>('.s-primary') ?? button;
      const bottom = block.getBoundingClientRect().bottom + window.scrollY;
      const header = document.querySelector('.cf-header')?.getBoundingClientRect().height ?? 0;
      const phone = window.innerWidth < 720;
      const budget = wallet && phone ? window.innerHeight - BOTTOM_NAV + (header - CONNECTED_HEADER) : window.innerHeight;
      setFit(bottom <= budget ? `fits · ${Math.round(budget - bottom)} px spare` : `over by ${Math.round(bottom - budget)} px`);
    };
    measure();
    const timer = setTimeout(measure, 300);
    window.addEventListener('resize', measure);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('resize', measure);
    };
  });
  return (
    <div className="st-devbar" data-over={fit.startsWith('over') || undefined}>
      <select aria-label={label} value={id} onChange={(e) => onChange(e.target.value)}>
        {Object.entries(SCREENS).map(([key, s]) => (
          <option key={key} value={key}>
            {s.name}
          </option>
        ))}
      </select>
      <output>{fit}</output>
    </div>
  );
}

/**
 * A sample trade in `status`, as the service would return it to its buyer: a sell offer of 0.05 BCH for 19,209.74
 * ARS, with every time set relative to now. Not a real trade: the escrow check in the page will not match it.
 */
function sampleTrade(status: TradeState): Trade {
  const now = Math.floor(Date.now() / 1000);
  const funded = !['Requested', 'Accepted', 'Dropped'].includes(status);
  const paid = ['Paid', 'Released', 'Disputed'].includes(status);
  return {
    id: SAMPLE_TRADE_ID,
    status,
    side: 'sell',
    offerTxid: SAMPLE_TX,
    buyerIdentity: 'b1'.repeat(32),
    sellerIdentity: 'c3'.repeat(32),
    asset: 'BCH',
    assetDecimals: 8,
    amount: '5000000',
    fiat: 'ARS',
    fiatAmount: '19209.74',
    buyerFeeBps: 100,
    buyerSessionPk: '03' + '22'.repeat(32),
    fees: [{ role: 'arbiter', pkh: '33'.repeat(20), satoshis: '25000' }],
    arbiterPk: '02' + '11'.repeat(32),
    createdAt: now - 1200,
    updatedAt: now - 60,
    requestExpiresAt: now + 3480,
    ...(status !== 'Requested' && { fundingDeadline: now + 1660 }),
    ...(funded && { fundingTxid: SAMPLE_TX, fundingVout: 0, fundedAt: now - 700, payableAt: now - 110, paymentDeadline: now + 1690, fundingConfirmations: 1 }),
    ...(paid && { paidAt: now - 30 }),
    ...(status === 'Disputed' && { disputedAt: now - 20, disputedBy: 'buyer' as const }),
    ...(status === 'Released' && { settlementTxid: SAMPLE_TX, completedAt: now - 10 }),
    ...(status === 'Dropped' && { withdrawnAt: now - 10 }),
  };
}
