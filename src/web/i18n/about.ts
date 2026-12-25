// About Campfire (pages/About.tsx). `es` must have the shape of `en`. The contract's path names (release, cancel,
// arbitrate, refund) are the contract's own words and stay as they are.

const en = {
  title: 'About Campfire',
  lead: 'Campfire lets two people trade Bitcoin Cash or PUSD for fiat money, with no exchange in the middle. This page explains how, step by step. Nothing here needs crypto experience.',
  getWallet: 'Get a wallet',
  walletIntro:
    'A wallet is a free app on your phone. Only you control it: Campfire never holds your money, and your BCH goes straight to your own wallet.',
  walletAfter: 'Install one, create a wallet, write down the recovery words somewhere safe, and come back here to connect it.',
  stepsTitle: 'A trade, step by step',
  steps: [
    {
      title: 'The seller publishes an offer',
      body: 'The offer says what is sold, the price (fixed, or the market price plus a margin), the range, how to pay and who the arbiter is. It is written on the Bitcoin Cash chain with a CashTokens NFT that marks it as open, so anyone can check it. The NFT is minted by a contract with no key, only for an offer that matches it.',
    },
    {
      title: 'A buyer takes it',
      body: 'The buyer picks an amount. The price is locked with a quote signed by the price oracle. Taking an offer needs no signature, the buyer does not need any BCH, and the service fee is included in what the buyer pays.',
    },
    {
      title: 'The seller locks the coins',
      body: 'The coins go into a contract made for this trade only: the escrow. The buyer’s browser rebuilds the contract from the trade terms and checks the deposit itself, instead of trusting Campfire.',
    },
    {
      title: 'The buyer pays and marks it as paid',
      body: 'The buyer pays the seller directly, by bank transfer or any method in the offer. The seller’s payment details are encrypted so that only this buyer can read them.',
    },
    {
      title: 'The seller releases the coins',
      body: 'When the money arrives, the seller signs the release and the contract pays the buyer’s wallet.',
    },
  ] as { title: string; body: string }[],
  contractTitle: 'What the contract allows',
  contractIntro:
    'The escrow is a small program on Bitcoin Cash. It has four ways out, and none of them pays anyone but the buyer or the seller. Campfire never holds the coins and cannot move them.',
  paths: {
    release: 'The seller signs: the coins go to the buyer. The normal ending.',
    cancel: 'The buyer signs: the coins go back to the seller. For when the buyer will not pay.',
    arbitrate: 'The arbiter’s signed verdict sends the coins to the buyer or to the seller, nobody else.',
    refund: '14 days after accepting the trade, the seller can take the coins back alone, in case everyone else disappears.',
  },
  everyPathBefore: 'Every path that has run on mainnet is linked on the ',
  everyPathLink: 'transparency page',
  everyPathAfter: '.',
  wrongTitle: 'If something goes wrong',
  wrongBody:
    'Each offer names an arbiter, and the buyer accepts it when taking the offer. Today Campfire is the arbiter, but the protocol lets an offer name any arbiter and any price oracle by its key. The arbiter only steps in if one of the two opens a dispute, and can only choose between them: it signs a decision, never a transaction, and can never keep the coins.',
  wrongAuto:
    'If the buyer does not mark the trade as paid before the payment window ends, the arbiter returns the coins to the seller automatically.',
  checkTitle: 'When it is safe to pay',
  checkTag: 'seconds or one block',
  check1:
    'When the seller locks the coins, the deposit reaches the network within seconds, but it is final only once it is in a block. Until then a dishonest seller could spend the same coins another way. So the buyer sees the payment details, and the time to pay starts, only after a check. Up to 50 USD, several nodes run by different people must all have the deposit: about 10 seconds. Above that, or if any of them does not have it, the buyer waits for a block: about 10 minutes on average, sometimes longer.',
  check2:
    'The nodes make fraud harder, not impossible: a transaction handed straight to a miner would not show in them. That is why there is a limit. The buyer’s browser does this check itself, without taking Campfire’s word for it. The coins the buyer receives are usable right away.',
  privacyTitle: 'Privacy',
  privacy: [
    'Connecting a wallet is the only sign-in. There are no accounts, passwords or e-mail addresses.',
    'Each trade uses a new key and a new address of your wallet, so trades are not linked on-chain.',
    'Payment details are encrypted in the browser and revealed only to the other person in the trade and, if one of you opens a dispute, to the arbiter.',
    'The chat is end-to-end encrypted and every message is signed by its author. Campfire stores only ciphertext. The arbiter can read it only if one of you opens a dispute. It stays open for seven days after the trade ends.',
    'Campfire can link the trades of one wallet, because it counts the reputation. That count is not on-chain and can be inflated with a second wallet.',
  ] as string[],
  realTitle: 'What happens on-chain',
  realIntro: 'Two labels appear across the site and stay visible even when the technical details are folded:',
  realChain: 'A real Bitcoin Cash transaction on mainnet. It links to a block explorer, so you can check it.',
  realOff: 'A step outside the blockchain, such as the fiat payment between the two of you. Campfire cannot check it, which is why there is an arbiter.',
  questions: 'Questions',
  faq: [
    { q: 'Do I need BCH to buy?', a: 'No. The seller locks the coins first. You only need a wallet to receive them.' },
    {
      q: 'What does it cost?',
      a: 'Publishing an offer has no service fee: whoever takes it pays a small fee to the arbiter and, at market price, to the price oracle, 0.5% each today. A buyer who takes a sell offer pays it with the price and needs no BCH; a seller who takes a buy offer pays it in BCH with the deposit. The seller also pays the network fee. The fee is shown before you take an offer, and Campfire pays the network fee to publish a buy offer.',
    },
    {
      q: 'Who holds the coins during a trade?',
      a: 'A contract on the Bitcoin Cash network. It can only pay the buyer or return the coins to the seller. Campfire cannot move them.',
    },
    {
      q: 'What if the other person disappears?',
      a: 'Either of you can open a dispute. An arbiter named in the offer then decides who gets the coins. The arbiter can never keep them.',
    },
    {
      q: 'When does my wallet ask me to sign?',
      a: 'Once to sign in, the first time you connect in a browser: it is free and moves no funds. After that, only when coins move: publishing a sell offer, locking coins, releasing them, or cancelling. Buttons that open your wallet say so.',
    },
    { q: 'What is PUSD?', a: 'A dollar token that lives on Bitcoin Cash. 1 PUSD stays close to 1 US dollar.' },
  ] as { q: string; a: string }[],
  seeOffers: 'See offers',
  seeOffersNote: 'Take one, or publish your own',
  transparency: 'Transparency',
  transparencyNote: 'Every contract path on mainnet',
  spec: 'Protocol spec',
  specNote: 'The details, for developers',
  openSource: 'Campfire is open source: ',
  builtFor: '. Built for BCH BLAZE 2026.',
};

const es: typeof en = {
  title: 'Acerca de Campfire',
  lead: 'Campfire permite que dos personas intercambien Bitcoin Cash o PUSD por dinero fíat, sin una plataforma en el medio. Esta página explica cómo, paso a paso. No hace falta saber de criptomonedas.',
  getWallet: 'Consigue una billetera',
  walletIntro:
    'Una billetera es una aplicación gratuita para tu teléfono. Solo tú la controlas: Campfire nunca guarda tu dinero, y tus BCH van directo a tu propia billetera.',
  walletAfter: 'Instala una, crea una billetera, anota las palabras de recuperación en un lugar seguro y vuelve aquí para conectarla.',
  stepsTitle: 'Una operación, paso a paso',
  steps: [
    {
      title: 'El vendedor publica una oferta',
      body: 'La oferta dice qué se vende, el precio (fijo, o el de mercado más un margen), el rango, cómo pagar y quién es el árbitro. Se escribe en la cadena de Bitcoin Cash con un NFT de CashTokens que la marca como abierta, así que cualquiera puede comprobarla. El NFT lo acuña un contrato sin clave, solo para una oferta que coincide con él.',
    },
    {
      title: 'Un comprador la toma',
      body: 'El comprador elige un monto. El precio queda fijo con una cotización firmada por el oráculo de precios. Tomar una oferta no requiere firma, el comprador no necesita tener BCH y la comisión del servicio va incluida en lo que paga.',
    },
    {
      title: 'El vendedor bloquea las monedas',
      body: 'Las monedas van a un contrato hecho solo para esta operación: la garantía. El navegador del comprador reconstruye el contrato a partir de las condiciones y revisa el depósito por su cuenta, en lugar de confiar en Campfire.',
    },
    {
      title: 'El comprador paga y lo marca como pagado',
      body: 'El comprador le paga directamente al vendedor, por transferencia bancaria o cualquier método de la oferta. Los datos de pago del vendedor están cifrados para que solo este comprador pueda leerlos.',
    },
    {
      title: 'El vendedor libera las monedas',
      body: 'Cuando llega el dinero, el vendedor firma la liberación y el contrato le paga a la billetera del comprador.',
    },
  ],
  contractTitle: 'Qué permite el contrato',
  contractIntro:
    'La garantía es un pequeño programa en Bitcoin Cash. Tiene cuatro salidas, y ninguna le paga a nadie más que al comprador o al vendedor. Campfire nunca guarda las monedas y no puede moverlas.',
  paths: {
    release: 'Firma el vendedor: las monedas van al comprador. Es el final normal.',
    cancel: 'Firma el comprador: las monedas vuelven al vendedor. Para cuando el comprador no va a pagar.',
    arbitrate: 'La decisión firmada del árbitro envía las monedas al comprador o al vendedor, a nadie más.',
    refund: '14 días después de aceptar la operación, el vendedor puede recuperar las monedas por su cuenta, por si todos los demás desaparecen.',
  },
  everyPathBefore: 'Cada salida que se usó en mainnet está enlazada en la ',
  everyPathLink: 'página de transparencia',
  everyPathAfter: '.',
  wrongTitle: 'Si algo sale mal',
  wrongBody:
    'Cada oferta nombra un árbitro, y el comprador lo acepta al tomar la oferta. Hoy el árbitro es Campfire, pero el protocolo permite que una oferta nombre a cualquier árbitro y a cualquier oráculo de precios por su clave. El árbitro solo interviene si uno de los dos abre una disputa, y solo puede elegir entre ellos: firma una decisión, nunca una transacción, y nunca puede quedarse con las monedas.',
  wrongAuto:
    'Si el comprador no marca la operación como pagada antes de que termine el plazo de pago, el árbitro le devuelve las monedas al vendedor automáticamente.',
  checkTitle: 'Cuándo se puede pagar',
  checkTag: 'segundos o un bloque',
  check1:
    'Cuando el vendedor bloquea las monedas, el depósito llega a la red en segundos, pero solo es definitivo cuando entra en un bloque. Hasta entonces, un vendedor deshonesto podría gastar esas mismas monedas de otra forma. Por eso el comprador ve los datos de pago, y empieza a correr su plazo, recién después de una comprobación. Hasta 50 USD, varios nodos de distintas personas tienen que tener todos el depósito: unos 10 segundos. Por encima de ese monto, o si alguno no lo tiene, el comprador espera un bloque: unos 10 minutos en promedio, a veces más.',
  check2:
    'Los nodos dificultan el fraude, pero no lo impiden: no verían una transacción entregada directamente a un minero. Por eso hay un límite. El navegador del comprador hace esta comprobación por su cuenta, sin confiar en la palabra de Campfire. Las monedas que recibe el comprador se pueden usar enseguida.',
  privacyTitle: 'Privacidad',
  privacy: [
    'Conectar una billetera es el único inicio de sesión. No hay cuentas, contraseñas ni correos electrónicos.',
    'Cada operación usa una clave nueva y una dirección nueva de tu billetera, así que las operaciones no quedan vinculadas en la cadena.',
    'Los datos de pago se cifran en el navegador y solo se les revelan a la otra persona de la operación y, si uno de los dos abre una disputa, al árbitro.',
    'El chat está cifrado de punta a punta y cada mensaje lo firma su autor. Campfire solo guarda texto cifrado. El árbitro puede leerlo solo si uno de los dos abre una disputa. Sigue abierto siete días después de que termina la operación.',
    'Campfire puede vincular las operaciones de una billetera, porque cuenta la reputación. Ese número no está en la cadena y se puede inflar con una segunda billetera.',
  ],
  realTitle: 'Qué pasa en la cadena',
  realIntro: 'En todo el sitio aparecen dos etiquetas, que se ven incluso con los detalles técnicos ocultos:',
  realChain: 'Una transacción real de Bitcoin Cash en mainnet. Enlaza a un explorador de bloques, así que puedes comprobarla.',
  realOff: 'Un paso fuera de la cadena de bloques, como el pago en dinero entre ustedes dos. Campfire no puede comprobarlo, y por eso existe el árbitro.',
  questions: 'Preguntas',
  faq: [
    { q: '¿Necesito BCH para comprar?', a: 'No. Primero el vendedor bloquea las monedas. Solo necesitas una billetera para recibirlas.' },
    {
      q: '¿Cuánto cuesta?',
      a: 'Publicar una oferta no paga comisión del servicio: la paga quien la toma, una pequeña tarifa al árbitro y, con precio de mercado, al oráculo de precios, hoy 0,5 % cada una. El comprador que toma una oferta de venta la paga junto con el precio y no necesita BCH; el vendedor que toma una oferta de compra la paga en BCH junto con el depósito. El vendedor también paga la comisión de la red. La tarifa se muestra antes de tomar la oferta, y Campfire paga la comisión de red para publicar una oferta de compra.',
    },
    {
      q: '¿Quién tiene las monedas durante una operación?',
      a: 'Un contrato en la red de Bitcoin Cash. Solo puede pagarle al comprador o devolverle las monedas al vendedor. Campfire no puede moverlas.',
    },
    {
      q: '¿Qué pasa si la otra persona desaparece?',
      a: 'Cualquiera de los dos puede abrir una disputa. Entonces un árbitro nombrado en la oferta decide quién recibe las monedas. El árbitro nunca puede quedarse con ellas.',
    },
    {
      q: '¿Cuándo me pide firmar mi billetera?',
      a: 'Una vez para iniciar sesión, la primera vez que conectas en un navegador: es gratis y no mueve fondos. Después, solo cuando se mueven monedas: al publicar una oferta de venta, bloquear monedas, liberarlas o cancelar. Los botones que abren tu billetera lo indican.',
    },
    { q: '¿Qué es PUSD?', a: 'Un token en dólares que vive en Bitcoin Cash. 1 PUSD se mantiene cerca de 1 dólar estadounidense.' },
  ],
  seeOffers: 'Ver ofertas',
  seeOffersNote: 'Toma una o publica la tuya',
  transparency: 'Transparencia',
  transparencyNote: 'Cada salida del contrato en mainnet',
  spec: 'Especificación del protocolo',
  specNote: 'Los detalles, para desarrolladores',
  openSource: 'Campfire es de código abierto: ',
  builtFor: '. Hecho para BCH BLAZE 2026.',
};

export const about = { en, es };
