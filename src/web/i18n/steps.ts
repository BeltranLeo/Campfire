// The frame every trade step shares (components/steps/): the support panel, the problem sheet and the step rail.
// `es` must have the shape of `en`; messages.ts checks it.

import { percentEs } from './take';

const en = {
  /** Names the step rail for screen readers. */
  rail: 'Trade progress',
  /** Read after the rail's current step: "Pay, current step". */
  current: 'current step',
  done: 'done',
  chat: 'Chat',
  details: 'Details',
  /** The tabs that hold the chat and the details, beside or under the step. */
  support: 'Chat and details',
  unread: (n: number): string => (n === 1 ? '1 new message' : `${n} new messages`),
  problem: 'Something wrong?',
  close: 'Close',
  // The status line and the figure under a step's title: short forms of what the trade page already says in full.
  forWhat: (what: string): string => `for ${what}`,
  left: 'left',
  toPay: 'to pay',
  toAccept: 'to accept',
  nothingCharged: 'Nothing is charged yet',
  dontPayYet: 'Don’t pay yet',
  lockedChecked: 'Locked for you · checked',
  lockedSeen: (n: number): string => `Locked · seen by ${n} nodes`,
  notInBlock: 'Locked, waiting for a block',
  stillLocked: 'Still locked for you',
  payAfterLock: 'You pay only once the coins are locked for you',
  checkFailed: 'Couldn’t check the deposit yet',
  ended: 'Trade ended',
  progress: 'Progress',
  /** The pay step's title: the button under it says the rest ("I've sent the payment"). */
  sendPayment: 'Send the payment',
  /** The seller's status line before the coins are locked; the details say the rest (you sign only when you lock). */
  nothingLocked: 'Nothing is locked yet',
  /** In a dispute, the seller's way to the release once the money arrived. */
  receivedPayment: 'I received the payment',
  /** The title of the seller's payment-details screen. */
  howPaid: 'How do you get paid?',
  // Creating an offer: the five screens, and the titles the create messages do not have.
  createSteps: ['What', 'Price', 'Amounts', 'Payment', 'Publish'] as readonly string[],
  createAmounts: (buying: boolean): string => (buying ? 'How much do you want to buy?' : 'How much do you want to sell?'),
  perCoin: (coin: string): string => `your price per ${coin}`,
  feeShort: (percent: number, fee: string): string => `includes the ${percent}% service fee (${fee})`,
};

const es: typeof en = {
  rail: 'Progreso del intercambio',
  current: 'paso actual',
  done: 'hecho',
  chat: 'Chat',
  details: 'Detalles',
  support: 'Chat y detalles',
  unread: (n: number): string => (n === 1 ? '1 mensaje nuevo' : `${n} mensajes nuevos`),
  problem: '¿Algún problema?',
  close: 'Cerrar',
  forWhat: (what: string): string => `por ${what}`,
  left: 'restantes',
  toPay: 'para pagar',
  toAccept: 'para aceptar',
  nothingCharged: 'Todavía no se cobra nada',
  dontPayYet: 'Todavía no pagues',
  lockedChecked: 'Bloqueados para ti · revisado',
  lockedSeen: (n) => `Bloqueados · vistos por ${n} nodos`,
  notInBlock: 'Bloqueados, falta un bloque',
  stillLocked: 'Siguen bloqueados para ti',
  payAfterLock: 'Pagas solo cuando las monedas están bloqueadas para ti',
  checkFailed: 'Aún no se pudo revisar el depósito',
  ended: 'Operación terminada',
  progress: 'Progreso',
  sendPayment: 'Envía el pago',
  nothingLocked: 'Todavía no hay nada bloqueado',
  receivedPayment: 'Recibí el pago',
  howPaid: '¿Cómo te pagan?',
  createSteps: ['Qué', 'Precio', 'Montos', 'Pago', 'Publicar'] as readonly string[],
  createAmounts: (buying: boolean): string => (buying ? '¿Cuánto quieres comprar?' : '¿Cuánto quieres vender?'),
  perCoin: (coin: string): string => `tu precio por ${coin}`,
  feeShort: (percent: number, fee: string): string => `incluye la comisión del servicio del ${percentEs(percent)} (${fee})`,
};

export const steps = { en, es };
