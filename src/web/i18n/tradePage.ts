// The trade page for the buyer and for visitors (pages/TradePage.tsx). `es` must have the shape of `en`.
// Dispute reasons are sent to the arbiter in English (`value`); only their labels change with the language.

const en = {
  backOffers: '← Offers',
  backTrades: '← My trades',
  backTransparency: '← Transparency',
  realEscrow: 'Real escrow on mainnet',
  nothingOnChain: 'Nothing on-chain yet',
  nothingWentOnChain: 'Nothing went on-chain',
  progress: 'Progress',
  allDone: (n: number) => `All ${n} steps done`,
  endedWith: (outcome: string) => `Ended · ${outcome}`,
  stepOf: (i: number, n: number, title: string) => `Step ${i} of ${n}: ${title}`,
  disputeReasons: [
    'The seller did not release after I paid',
    'The payment details do not work',
    'The seller is not answering',
    'Something else',
  ] as readonly string[],
  // Errors of the buyer's actions
  notMarked: 'The trade was not marked as paid',
  notDisputed: 'The dispute was not opened',
  notCancelled: 'The trade was not cancelled',
  notAccepted: 'The request was not accepted',
  notDeclined: 'The request was not declined',
  notWithdrawn: 'The request was not cancelled',
  stillPreparing: 'Campfire is still preparing your wallet. Try again in a moment.',
  nothingAccepted: (problem: string) => `${problem} Nothing was accepted.`,
  // Something wrong?
  somethingWrong: 'Something wrong?',
  askArbiter: 'Ask the arbiter for help',
  cancelReturn: (coins: string) => `Cancel and return ${coins}`,
  cancelNote: (isBch: boolean) => `Ends the trade and sends the locked ${isBch ? 'BCH' : 'coins'} back to the seller.`,
  cancelSigns: 'Signs in your wallet. Returns the funds to the seller.',
  cancelTrade: 'Cancel trade',
  // Requested
  waitingAccept: 'Waiting for the seller to accept',
  nothingCharged: 'You have not paid anything. Nothing is charged if the seller does not answer.',
  leftOnQuote: 'left for the seller to accept',
  priceLocked: (floating: boolean): string =>
    floating
      ? 'The seller accepts at the price of that moment. If it rose more than 2%, you confirm the new price first. If the seller does not accept in time, the trade is dropped and nothing is charged.'
      : 'The price is fixed. If the seller does not accept in time, the trade is dropped and nothing is charged.',
  // A floating price that moved more than 2% against the taker while the request waited (components/NewPrice.tsx).
  newPriceTitle: 'The price moved: confirm it to go on',
  newPriceBody: (fiat: string, buyer: boolean) =>
    buyer
      ? `The market rose more than 2% while your request waited. At today's price you pay ${fiat}. Confirm it and the seller can accept, or cancel the request.`
      : `The market fell more than 2% while your request waited. At today's price you get ${fiat}. Confirm it and the buyer can accept, or cancel the request.`,
  confirmPrice: 'Confirm the new price',
  notConfirmed: 'The new price was not confirmed',
  leftToConfirm: 'left to confirm',
  waitingNewPriceTitle: 'Waiting for them to confirm the new price',
  waitingNewPriceBody:
    'The market moved more than 2% against the person who took your offer, so they confirm the new price first. Then you can accept.',
  leftForConfirm: 'left for them to confirm',
  backToOffers: 'Back to offers',
  cancelRequest: 'Cancel request',
  // Accepted
  waitingLock: (coins: string) => `Waiting for the seller to lock ${coins}`,
  dontPayYet: (coins: string, isBch: boolean) => `Don't pay yet. We'll tell you when ${coins} ${isBch ? 'is' : 'are'} locked.`,
  leftToLock: (coins: string) => `left for the seller to lock ${coins}`,
  // Funded
  sendPayment: 'Send the payment, then mark it as paid',
  lockedForYou: "The seller's coins are locked for you. They can only go to you or back to the seller.",
  leftToMark: 'left to mark as paid. After that the arbiter returns the funds to the seller.',
  noSignatureNeeded: 'No signature needed',
  sentPayment: "I've sent the payment",
  confirmPaidTitle: (fiat: string) => `Did ${fiat} leave your account?`,
  confirmPaidBody: 'Mark it only once the transfer has gone out. The seller is asked to check their account and release the coins, and this step cannot be undone.',
  confirmPaid: 'Yes, I sent it',
  notYet: 'Not yet',
  wrongFunded: "The seller isn't answering, or the payment details don't work.",
  cancelFunded: 'Signs in your wallet. Only if you have not paid.',
  // Paid
  waitingRelease: 'Waiting for the seller to release',
  youMarked: (amount: string) => `You marked the payment as sent. When the seller confirms it, ${amount} go to your wallet.`,
  wrongPaid: "The seller hasn't released after you paid.",
  cancelPaid: 'Signs in your wallet. If you already paid, ask the arbiter instead.',
  confirmCancelTitle: (fiat: string) => `Cancel after marking ${fiat} as paid?`,
  confirmCancelBody:
    'Cancelling sends the coins back to the seller for good. If you paid and the seller has not given the money back, you lose it: ask the arbiter instead. Cancel only if you did not pay, or the seller already returned it.',
  confirmCancel: 'Yes, cancel and return them',
  goBack: 'Go back',
  // Disputed
  reviewing: 'The arbiter is reviewing this trade',
  disputeBy: (bySeller: boolean, at: string | null) =>
    `${bySeller ? 'The seller opened a dispute' : 'You opened a dispute'}${at ? ` at ${at}` : ''}. The arbiter can now read the chat and will decide for the buyer or the seller.`,
  // A seller's request on a buy offer
  sellerWants: (amount: string) => `A seller wants to sell you ${amount}`,
  acceptFree: 'Accepting is free and needs no signature. You pay only after the coins are locked for you.',
  leftToAccept: 'left to accept',
  youWillPay: (fiat: string, methods: string | null) => `You will pay ${fiat}${methods ? ` by ${methods}` : ''}, after the coins are locked for you.`,
  or: 'or',
  doNotAccept: 'Do not accept this request',
  noSignature: 'No signature needed.',
  accept: 'Accept',
  decline: 'Decline',
  // 0-conf
  checkingLock: 'Checking the lock… ready in a few seconds',
  checkingLockBody: (seconds: number) =>
    `Bitcoin Cash nodes publish a double-spend proof (DSProof) within seconds if anyone tries to spend these coins twice. Ready in about ${seconds} s.`,
  safe: 'Safe at 0-conf',
  confirmedInBlock: 'Confirmed in a block',
  confirmedInBlockBody: 'The locked coins are in a block, so they can no longer be spent twice.',
  safeBody: (seconds: number) =>
    `The locked coins reached the network and no double-spend attempt was seen in ${seconds} seconds. On Bitcoin Cash you can rely on it now, without waiting for a block.`,
  doubleSpend: 'Double-spend attempt detected',
  doubleSpendBody: 'Do not pay. The network saw an attempt to spend the locked coins twice. Wait until they are confirmed in a block.',
  noDsCheck: 'Could not check for double spends',
  noDsCheckReal: 'Wait for 1 confirmation before you pay.',
  uncovered: 'Not covered by double-spend proofs',
  uncoveredBody:
    'Some of the locked coins come from a contract, not from a plain address (or from an unconfirmed transaction that spent one). Double-spend proofs do not cover those coins, so the network would not warn you of a double spend. You can still go on at 0-conf; after 1 confirmation the risk is gone.',
  // The escrow check
  checkingDeposit: 'Checking the deposit on-chain…',
  checkFailed: 'This browser could not check the deposit on-chain right now. It will retry. Do not pay until it is checked.',
  mismatch: 'The escrow does not match the trade terms',
  mismatchBody: 'Do not pay. This browser rebuilt the contract from the terms and got a different result. Open a dispute or contact the arbiter.',
  foreignArbiter: 'The arbiter of this trade is not Campfire',
  foreignArbiterBody: 'Do not pay. Campfire could not decide a dispute in this trade, and whoever holds the arbiter key could send the coins back to the seller after you pay.',
  depositMissing: 'The deposit is not visible on-chain yet',
  depositMissingBody: 'Do not pay until it appears. This browser looks for it at the escrow address every 15 seconds.',
  // Payment details
  cannotDecrypt: "The payment details could not be decrypted with this browser's key for the trade.",
  doNotPay: 'Do not pay',
  unsigned: 'These payment details are not signed by the seller of this trade. Open a dispute so the arbiter can look at it.',
  amount: 'Amount',
  payTo: 'Pay to',
  method: 'Method',
  reference: 'Reference',
  // Endings
  completed: 'Trade completed',
  releasedBySeller: (amount: string) => `The seller released ${amount} to your wallet.`,
  releasedByArbiter: (amount: string) => `The arbiter released ${amount} to your wallet.`,
  useRightAway: 'You can use them right away: on Bitcoin Cash there is no need to wait for a block.',
  release: 'Release',
  arbitrate: 'Arbitrate',
  receivedAt: 'Received at',
  completedAt: 'Completed',
  decidedSeller: 'The arbiter decided for the seller',
  fundsBack: 'The funds went back to the seller.',
  windowEnded: 'The payment window ended',
  notMarkedInTime: (minutes: number | null) =>
    `The trade was not marked as paid${minutes ? ` within ${minutes} minutes` : ' in time'}, so the arbiter returned the funds to the seller. You were not charged.`,
  verdict: 'Verdict',
  forSeller: 'For the seller',
  forSellerAuto: 'For the seller, issued automatically',
  ended: 'Ended',
  dropped: 'The trade was dropped',
  droppedBody: 'The seller did not accept and lock the coins in time. Nothing was charged.',
  withdrawn: 'The request was cancelled',
  withdrawnBody: 'It was cancelled before it was accepted. Nothing was locked or charged.',
  cancelled: 'Trade cancelled',
  cancelledBody: 'You cancelled the trade. The coins went back to the seller. You were not charged.',
  returned: 'The coins went back to the seller',
  returnedBody: 'The locked coins went back to the seller.',
  cancel: 'Cancel',
  refund: 'Refund',
  seeAllPaths: 'See all contract paths',
  // Visitors
  visitor: 'You are viewing this trade as a visitor.',
  visitorBody: 'Payment details and chat are visible only to the buyer and the seller. Everything on-chain is public and linked on this page.',
  visitorPublicBody:
    'Who traded, the fiat amount, the payment details and the chat are visible only to the buyer, the seller and, in a dispute, the arbiter. Everything on-chain is public and linked on this page.',
  settlement: 'Settlement',
  // Invented copy: a visitor's title for a trade that has ended says what happened, since the public view has no fiat.
  visitorTitle: (status: string, amount: string): string | null => {
    switch (status) {
      case 'Released':
        return `${amount} released to the buyer`;
      case 'ResolvedBuyer':
        return `${amount} released to the buyer by the arbiter`;
      case 'ResolvedSeller':
        return `${amount} returned to the seller by the arbiter`;
      case 'Cancelled':
        return `${amount} returned to the seller: the buyer cancelled`;
      case 'Refunded':
        return `${amount} refunded to the seller`;
      case 'Dropped':
        return `A trade for ${amount} that never started`;
      default:
        return null;
    }
  },
  // On-chain details
  forChecking: 'For checking the trade yourself: the contract address, the transactions, the price quote and the other person.',
  escrow: 'Escrow contract',
  notCreated: 'Not created yet',
  notCreatedBody: 'The contract address exists once both sides have accepted. Nothing is on-chain yet.',
  address: 'Address',
  held: 'Held',
  holds: 'Holds',
  feeBudget: (amount: string, fee: string) => ` (${amount} + ${fee} fee budget)`,
  deposit: 'Deposit',
  tradeId: 'Trade ID',
  refundPath: 'Refund path',
  recoverAfter: (when: string) => `Seller can recover the funds after ${when}`,
  derived: 'The address is derived from the trade terms. Anyone with the terms can recompute it.',
  checkedHere: 'Checked by this browser',
  checkTerms: 'The trade ID is the hash of the published terms.',
  checkAddress: 'The address is the contract built from those terms.',
  checkPayout: 'The contract pays the buyer at an address of your wallet.',
  checkFunding: (holds: string) => `The deposit holds exactly ${holds}.`,
  checkDs: (clock: string) => `No double-spend proof for the deposit (checked at ${clock}).`,
  checkDsUncovered: 'Double-spend proofs cannot cover this deposit: it spends a coin from a contract.',
  checkConfirmed: 'The deposit is confirmed in a block.',
  terms: 'Trade terms',
  price: 'Price',
  floating: (margin: string) => `Floating, ${margin}.`,
  marketPrice: 'market price',
  quoteSigned: 'Quote signed by oracle',
  fiatAmount: 'Fiat amount',
  // `percent` is 1 for 1%: the service fee the buyer pays back when they took a sell offer (protocol section 5.1).
  includesFee: (percent: number) => `Includes the ${percent}% service fee, paid by whoever takes an offer.`,
  paidTo: 'Paid to',
  chosenOnAccept: 'Chosen when the buyer accepts',
  yourAddress: 'An address of your wallet',
  arbiter: 'Arbiter',
  offer: 'Offer',
  buyOfferSponsored: 'Buy offer. Publishing fee paid by Campfire',
  buyer: 'Buyer',
  seller: 'Seller',
  completedAs: (role: 'buyer' | 'seller') => ` completed as ${role}`,
  // Invented copy: the other person's name under the title, and how many trades the reader completed with them.
  partyLabel: (role: 'buyer' | 'seller'): string => (role === 'buyer' ? 'Buyer:' : 'Seller:'),
  withYou: (n: number) => (n === 0 ? 'first time' : `${n} with you`),
  since: (date: string) => ` · since ${date}`,
  countedByCampfire: 'Counted by Campfire. It cannot be verified on-chain and can be inflated with a second wallet.',
  // Loading and errors
  loading: 'Loading trade…',
  trade: 'Trade',
  notFound: 'Trade not found',
  noTradeWithId: 'No trade has the ID',
  checkLink: 'Check the link. If it is your trade, connect your wallet and open Trades in the menu.',
  loadError: 'We could not load this trade',
  loadErrorBody: 'The server did not answer. Your funds are not affected: the escrow lives on-chain, not on this server.',
};

const es: typeof en = {
  backOffers: '← Ofertas',
  backTrades: '← Mis operaciones',
  backTransparency: '← Transparencia',
  realEscrow: 'Garantía real en mainnet',
  nothingOnChain: 'Todavía nada en la cadena',
  nothingWentOnChain: 'Nada llegó a la cadena',
  progress: 'Progreso',
  allDone: (n) => `Los ${n} pasos están completos`,
  endedWith: (outcome) => `Terminó · ${outcome}`,
  stepOf: (i, n, title) => `Paso ${i} de ${n}: ${title}`,
  disputeReasons: [
    'El vendedor no liberó después de que pagué',
    'Los datos de pago no funcionan',
    'El vendedor no responde',
    'Otro motivo',
  ],
  notMarked: 'No se marcó la operación como pagada',
  notDisputed: 'No se abrió la disputa',
  notCancelled: 'No se canceló la operación',
  notAccepted: 'No se aceptó la solicitud',
  notDeclined: 'No se rechazó la solicitud',
  notWithdrawn: 'No se canceló la solicitud',
  stillPreparing: 'Campfire todavía está preparando tu billetera. Vuelve a intentarlo en un momento.',
  nothingAccepted: (problem) => `${problem} No se aceptó nada.`,
  somethingWrong: '¿Algo anda mal?',
  askArbiter: 'Pedir ayuda al árbitro',
  cancelReturn: (coins) => `Cancelar y devolver ${coins}`,
  cancelNote: (isBch) => `Termina la operación y devuelve ${isBch ? 'los BCH bloqueados' : 'las monedas bloqueadas'} al vendedor.`,
  cancelSigns: 'Se firma en tu billetera. Devuelve los fondos al vendedor.',
  cancelTrade: 'Cancelar la operación',
  waitingAccept: 'Esperando que el vendedor acepte',
  nothingCharged: 'No pagaste nada. No se cobra nada si el vendedor no responde.',
  leftOnQuote: 'para que el vendedor acepte',
  priceLocked: (floating: boolean): string =>
    floating
      ? 'El vendedor acepta al precio de ese momento. Si subió más de un 2 %, primero confirmas el precio nuevo. Si el vendedor no acepta a tiempo, la operación queda sin efecto y no se cobra nada.'
      : 'El precio está fijo. Si el vendedor no acepta a tiempo, la operación queda sin efecto y no se cobra nada.',
  newPriceTitle: 'El precio cambió: confírmalo para seguir',
  newPriceBody: (fiat: string, buyer: boolean) =>
    buyer
      ? `El mercado subió más de un 2 % mientras tu solicitud esperaba. Al precio de hoy pagas ${fiat}. Confírmalo y el vendedor podrá aceptar, o cancela la solicitud.`
      : `El mercado bajó más de un 2 % mientras tu solicitud esperaba. Al precio de hoy recibes ${fiat}. Confírmalo y el comprador podrá aceptar, o cancela la solicitud.`,
  confirmPrice: 'Confirmar el precio nuevo',
  notConfirmed: 'No se confirmó el precio nuevo',
  leftToConfirm: 'para confirmar',
  waitingNewPriceTitle: 'Esperando que confirme el precio nuevo',
  waitingNewPriceBody:
    'El mercado se movió más de un 2 % en contra de quien tomó tu oferta, así que primero confirma el precio nuevo. Después puedes aceptar.',
  leftForConfirm: 'para que confirme',
  backToOffers: 'Volver a las ofertas',
  cancelRequest: 'Cancelar la solicitud',
  waitingLock: (coins) => `Esperando que el vendedor bloquee ${coins}`,
  dontPayYet: (coins, isBch) => `Todavía no pagues. Te avisamos cuando ${coins} ${isBch ? 'estén bloqueados' : 'estén bloqueadas'}.`,
  leftToLock: (coins) => `para que el vendedor bloquee ${coins}`,
  sendPayment: 'Envía el pago y márcalo como pagado',
  lockedForYou: 'Las monedas del vendedor están bloqueadas para ti. Solo pueden ir a ti o volver al vendedor.',
  leftToMark: 'para marcarlo como pagado. Después, el árbitro devuelve los fondos al vendedor.',
  noSignatureNeeded: 'No hace falta firmar',
  sentPayment: 'Ya envié el pago',
  confirmPaidTitle: (fiat) => `¿Ya salieron ${fiat} de tu cuenta?`,
  confirmPaidBody: 'Márcalo solo cuando la transferencia ya haya salido. Al vendedor se le pide que revise su cuenta y libere las monedas, y este paso no se puede deshacer.',
  confirmPaid: 'Sí, ya lo envié',
  notYet: 'Todavía no',
  wrongFunded: 'El vendedor no responde, o los datos de pago no funcionan.',
  cancelFunded: 'Se firma en tu billetera. Solo si no pagaste.',
  waitingRelease: 'Esperando que el vendedor libere',
  youMarked: (amount) => `Marcaste el pago como enviado. Cuando el vendedor lo confirme, ${amount} van a tu billetera.`,
  wrongPaid: 'El vendedor no liberó después de que pagaste.',
  cancelPaid: 'Se firma en tu billetera. Si ya pagaste, mejor pide ayuda al árbitro.',
  confirmCancelTitle: (fiat) => `¿Cancelar después de marcar el pago de ${fiat}?`,
  confirmCancelBody:
    'Cancelar devuelve las monedas al vendedor para siempre. Si pagaste y el vendedor no te devolvió el dinero, lo pierdes: mejor pide ayuda al árbitro. Cancela solo si no pagaste o si el vendedor ya te lo devolvió.',
  confirmCancel: 'Sí, cancelar y devolver',
  goBack: 'Volver',
  reviewing: 'El árbitro está revisando esta operación',
  disputeBy: (bySeller, at) =>
    `${bySeller ? 'El vendedor abrió una disputa' : 'Abriste una disputa'}${at ? ` a las ${at}` : ''}. El árbitro ahora puede leer el chat y decidirá a favor del comprador o del vendedor.`,
  sellerWants: (amount) => `Un vendedor quiere venderte ${amount}`,
  acceptFree: 'Aceptar es gratis y no hace falta firmar. Pagas recién cuando las monedas estén bloqueadas para ti.',
  leftToAccept: 'para aceptar',
  youWillPay: (fiat, methods) => `Pagarás ${fiat}${methods ? ` con ${methods}` : ''}, cuando las monedas estén bloqueadas para ti.`,
  or: 'o',
  doNotAccept: 'No aceptes esta solicitud',
  noSignature: 'No hace falta firmar.',
  accept: 'Aceptar',
  decline: 'Rechazar',
  checkingLock: 'Revisando el bloqueo… listo en unos segundos',
  checkingLockBody: (seconds) =>
    `Si alguien intenta gastar estas monedas dos veces, los nodos de Bitcoin Cash publican una prueba de doble gasto (DSProof) en segundos. Listo en unos ${seconds} s.`,
  safe: 'Seguro con 0-conf',
  confirmedInBlock: 'Confirmado en un bloque',
  confirmedInBlockBody: 'Las monedas bloqueadas ya están en un bloque, así que no se pueden gastar dos veces.',
  safeBody: (seconds) =>
    `Las monedas bloqueadas llegaron a la red y no se vio ningún intento de doble gasto en ${seconds} segundos. En Bitcoin Cash ya puedes confiar en eso, sin esperar un bloque.`,
  doubleSpend: 'Se detectó un intento de doble gasto',
  doubleSpendBody: 'No pagues. La red vio un intento de gastar dos veces las monedas bloqueadas. Espera a que se confirmen en un bloque.',
  noDsCheck: 'No se pudo revisar si hay dobles gastos',
  noDsCheckReal: 'Espera 1 confirmación antes de pagar.',
  uncovered: 'Sin protección de pruebas de doble gasto',
  uncoveredBody:
    'Parte de las monedas bloqueadas sale de un contrato y no de una dirección común (o de una transacción sin confirmar que gastó una). Las pruebas de doble gasto no cubren esas monedas, así que la red no te avisaría de un doble gasto. Puedes seguir con 0-conf; tras 1 confirmación el riesgo desaparece.',
  checkingDeposit: 'Revisando el depósito en la cadena…',
  checkFailed: 'Este navegador no pudo revisar el depósito en la cadena en este momento. Lo volverá a intentar. No pagues hasta que lo revise.',
  mismatch: 'La garantía no coincide con las condiciones de la operación',
  mismatchBody: 'No pagues. Este navegador reconstruyó el contrato a partir de las condiciones y obtuvo otro resultado. Abre una disputa o contacta al árbitro.',
  foreignArbiter: 'El árbitro de esta operación no es Campfire',
  foreignArbiterBody: 'No pagues. Campfire no podría resolver una disputa en esta operación, y quien tenga la clave del árbitro podría devolverle las monedas al vendedor después de que pagues.',
  depositMissing: 'El depósito todavía no se ve en la cadena',
  depositMissingBody: 'No pagues hasta que aparezca. Este navegador lo busca en la dirección de la garantía cada 15 segundos.',
  cannotDecrypt: 'Los datos de pago no se pudieron descifrar con la clave de este navegador para la operación.',
  doNotPay: 'No pagues',
  unsigned: 'Estos datos de pago no están firmados por el vendedor de esta operación. Abre una disputa para que el árbitro lo revise.',
  amount: 'Monto',
  payTo: 'Pagar a',
  method: 'Método',
  reference: 'Referencia',
  completed: 'Operación completada',
  releasedBySeller: (amount) => `El vendedor liberó ${amount} a tu billetera.`,
  releasedByArbiter: (amount) => `El árbitro liberó ${amount} a tu billetera.`,
  useRightAway: 'Puedes usarlos de inmediato: en Bitcoin Cash no hace falta esperar un bloque.',
  release: 'Liberación',
  arbitrate: 'Arbitraje',
  receivedAt: 'Recibido en',
  completedAt: 'Completada',
  decidedSeller: 'El árbitro decidió a favor del vendedor',
  fundsBack: 'Los fondos volvieron al vendedor.',
  windowEnded: 'Terminó el plazo de pago',
  notMarkedInTime: (minutes) =>
    `La operación no se marcó como pagada${minutes ? ` en ${minutes} minutos` : ' a tiempo'}, así que el árbitro devolvió los fondos al vendedor. No se te cobró nada.`,
  verdict: 'Decisión',
  forSeller: 'A favor del vendedor',
  forSellerAuto: 'A favor del vendedor, emitida automáticamente',
  ended: 'Terminó',
  dropped: 'La operación quedó sin efecto',
  droppedBody: 'El vendedor no aceptó ni bloqueó las monedas a tiempo. No se cobró nada.',
  withdrawn: 'Se canceló la solicitud',
  withdrawnBody: 'Se canceló antes de que la aceptaran. No se bloqueó ni se cobró nada.',
  cancelled: 'Operación cancelada',
  cancelledBody: 'Cancelaste la operación. Las monedas volvieron al vendedor. No se te cobró nada.',
  returned: 'Las monedas volvieron al vendedor',
  returnedBody: 'Las monedas bloqueadas volvieron al vendedor.',
  cancel: 'Cancelación',
  refund: 'Reembolso',
  seeAllPaths: 'Ver todos los caminos del contrato',
  visitor: 'Estás viendo esta operación como visitante.',
  visitorBody: 'Los datos de pago y el chat solo los ven el comprador y el vendedor. Todo lo que está en la cadena es público y está enlazado en esta página.',
  visitorPublicBody:
    'Quiénes operan, el monto en fíat, los datos de pago y el chat solo los ven el comprador, el vendedor y, si hay una disputa, el árbitro. Todo lo que está en la cadena es público y está enlazado en esta página.',
  settlement: 'Cierre',
  visitorTitle: (status, amount) => {
    switch (status) {
      case 'Released':
        return `${amount} liberados al comprador`;
      case 'ResolvedBuyer':
        return `${amount} liberados al comprador por el árbitro`;
      case 'ResolvedSeller':
        return `${amount} devueltos al vendedor por el árbitro`;
      case 'Cancelled':
        return `${amount} devueltos al vendedor: el comprador canceló`;
      case 'Refunded':
        return `${amount} reembolsados al vendedor`;
      case 'Dropped':
        return `Una operación por ${amount} que no llegó a empezar`;
      default:
        return null;
    }
  },
  forChecking: 'Para que revises la operación por tu cuenta: la dirección del contrato, las transacciones, la cotización y la otra persona.',
  escrow: 'Contrato de garantía',
  notCreated: 'Todavía no se creó',
  notCreatedBody: 'La dirección del contrato existe cuando ambas partes aceptaron. Todavía no hay nada en la cadena.',
  address: 'Dirección',
  held: 'Tenía',
  holds: 'Tiene',
  feeBudget: (amount, fee) => ` (${amount} + ${fee} para comisiones)`,
  deposit: 'Depósito',
  tradeId: 'ID de la operación',
  refundPath: 'Camino de reembolso',
  recoverAfter: (when) => `El vendedor puede recuperar los fondos después del ${when}`,
  derived: 'La dirección se deriva de las condiciones de la operación. Cualquiera que las tenga puede volver a calcularla.',
  checkedHere: 'Revisado por este navegador',
  checkTerms: 'El ID de la operación es el hash de las condiciones publicadas.',
  checkAddress: 'La dirección es el contrato construido con esas condiciones.',
  checkPayout: 'El contrato le paga al comprador en una dirección de tu billetera.',
  checkFunding: (holds) => `El depósito contiene exactamente ${holds}.`,
  checkDs: (clock) => `No hay prueba de doble gasto para el depósito (revisado a las ${clock}).`,
  checkDsUncovered: 'Las pruebas de doble gasto no pueden cubrir este depósito: gasta una moneda de un contrato.',
  checkConfirmed: 'El depósito está confirmado en un bloque.',
  terms: 'Condiciones de la operación',
  price: 'Precio',
  floating: (margin) => `Variable, ${margin}.`,
  marketPrice: 'precio de mercado',
  quoteSigned: 'Cotización firmada por el oráculo',
  fiatAmount: 'Monto en moneda local',
  includesFee: (percent) => `Incluye la comisión del servicio del ${String(percent).replace('.', ',')} %, que paga quien toma una oferta.`,
  paidTo: 'Se paga a',
  chosenOnAccept: 'Se elige cuando el comprador acepta',
  yourAddress: 'Una dirección de tu billetera',
  arbiter: 'Árbitro',
  offer: 'Oferta',
  buyOfferSponsored: 'Oferta de compra. Campfire pagó la comisión de publicación',
  buyer: 'Comprador',
  seller: 'Vendedor',
  completedAs: (role) => ` completadas como ${role === 'buyer' ? 'comprador' : 'vendedor'}`,
  partyLabel: (role) => (role === 'buyer' ? 'Comprador:' : 'Vendedor:'),
  withYou: (n) => (n === 0 ? 'primera vez' : `${n} contigo`),
  since: (date) => ` · desde el ${date}`,
  countedByCampfire: 'Lo cuenta Campfire. No se puede verificar en la cadena y se puede inflar con una segunda billetera.',
  loading: 'Cargando la operación…',
  trade: 'Operación',
  notFound: 'No se encontró la operación',
  noTradeWithId: 'Ninguna operación tiene el ID',
  checkLink: 'Revisa el enlace. Si es tu operación, conecta tu billetera y abre Operaciones en el menú.',
  loadError: 'No pudimos cargar esta operación',
  loadErrorBody: 'El servidor no respondió. Tus fondos no se ven afectados: la garantía vive en la cadena, no en este servidor.',
};

export const tradePage = { en, es };
