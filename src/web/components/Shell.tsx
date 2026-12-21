import { Suspense, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router';
import { PROTOCOL_SPEC_URL, REPO_URL } from '../links';
import { setLang, useLang, useMessages } from '../lang';
import type { Lang, Messages } from '../messages';
import { alertsOn, askToNotify, canAskToNotify, setAlertsOn } from '../alerts';
import { pushSupport } from '../push';
import { useWalletCoinsSync } from '../walletCoins';
import { useWallet } from '../wallet';
import logoDark from '../logos/logo-dark.svg';
import logoSymbol from '../logos/symbol-64.png';
import { AdvancedSwitch } from './AdvancedSwitch';
import { Icon, type IconName } from './Icon';
import { PageSkeleton } from './States';
import { NavBadge, NotificationsProvider } from './Notifications';
import { BottomNav, WalletButton, WalletError } from './Wallet';

// Three links at most. With a wallet: Offers, Trades and How it works; Home is the logo, the chats are a tab of Trades
// and each trade's own page, and Transparency is in the wallet menu and the footer. Without a wallet: Offers, How it
// works and Transparency, for someone checking the project. Trades counts the trades waiting for this person and the
// unread messages (components/Notifications.tsx). Below 720px, with a wallet, this nav is hidden: BottomNav takes over.
const NAV: { to: string; label: keyof Messages['nav']; app?: boolean; guest?: boolean }[] = [
  { to: '/offers', label: 'offers' },
  { to: '/trades', label: 'trades', app: true },
  // The page is About, but a newcomer looks for how it works.
  { to: '/about', label: 'about' },
  { to: '/transparency', label: 'transparency', guest: true },
];

export function Shell() {
  const wallet = useWallet();
  const connected = wallet.status === 'connected';
  // One read of the wallet's coins feeds the balance in the header and the pages that need the coins.
  useWalletCoinsSync();
  const nav = NAV.filter((item) => (connected ? !item.guest : !item.app));
  const t = useMessages().nav;
  // The landing page (a visitor at "/") brings its own header and footer.
  const landing = useLocation().pathname === '/' && wallet.status !== 'connected' && wallet.status !== 'connecting';

  // The provider is always there, so connecting or disconnecting never remounts the page; it is idle without a wallet.
  return (
    <NotificationsProvider identity={connected ? wallet.identity : null}>
      {!landing && (
        <header className="cf-header">
          <div className="s-headerbar">
            {/* The logo is a file, never the word set in a font: the version for the night-blue header. */}
            <Link className="cf-logo" to="/" aria-label={t.logo}>
              <img src={logoDark} alt="" data-wordmark />
              {/* On a phone only the symbol shows, so the logo, the nav and the wallet button share one row. */}
              <img src={logoSymbol} alt="" data-symbol />
            </Link>
            <nav className="cf-nav" data-app={connected || undefined} aria-label={t.label}>
              {nav.map((item) => (
                // `end` keeps "/" from matching every route.
                <NavLink key={item.to} to={item.to} end={item.to === '/'}>
                  {t[item.label]}
                  {connected && <NavBadge to={item.to} />}
                </NavLink>
              ))}
            </nav>
            <span className="cf-grow" />
            <WalletButton />
          </div>
        </header>
      )}
      <WalletError />
      <Suspense fallback={<PageSkeleton />}>
        <Outlet />
      </Suspense>
      {!landing && <Footer />}
      {connected && <BottomNav />}
    </NotificationsProvider>
  );
}

// The landing page's footer (landing.html): the logo and one sentence, then three columns of links. Its bottom row
// holds the display settings instead of the landing page's language links.
function Footer() {
  const m = useMessages();
  const t = m.footer;
  return (
    <footer className="cf-footer">
      <div className="s-footer">
        <div className="s-footbrand">
          <img src={logoDark} alt="Campfire" />
          <p>{t.tagline}</p>
        </div>
        <div className="s-footcol">
          <h2>{t.product}</h2>
          <ul>
            <li><Link to="/offers">{m.nav.offers}</Link></li>
            <li><Link to="/trades">{t.myTrades}</Link></li>
          </ul>
        </div>
        <div className="s-footcol">
          <h2>{t.learn}</h2>
          <ul>
            <li><Link to="/about">{m.nav.about}</Link></li>
            <li><Link to="/roadmap">{t.roadmap}</Link></li>
            <li><a href={PROTOCOL_SPEC_URL}>{t.spec}</a></li>
          </ul>
        </div>
        <div className="s-footcol">
          <h2>{t.verify}</h2>
          <ul>
            <li><Link to="/transparency">{m.nav.transparency}</Link></li>
            <li><a href={REPO_URL}>{t.source}</a></li>
          </ul>
        </div>
        {/* Display settings stay in view in one compact row, so nothing opens and the footer never shifts. The
            technical-details switch is here too, so a visitor without a wallet sees it right away and
            can open every technical detail at once. */}
        <div className="s-footbottom">
          <span>{t.mainnet}</span>
          <div className="s-footsettings">
            <LangSwitch />
            <AlertsSwitch />
            <AdvancedSwitch compact />
          </div>
        </div>
      </div>
      {/* Safari on iPhone and iPad sends push notifications only to a site on the Home Screen (push.ts). */}
      {pushSupport() === 'install' && <p className="cf-small cf-muted s-footnote">{t.installForPush}</p>}
    </footer>
  );
}

// Sound and system notifications when a trade waits for this person (alerts.ts). Turning them on is a click, so it
// can ask for the browser's permission and play the sound once as a sample.
function AlertsSwitch() {
  const [on, setOn] = useState(alertsOn);
  // Sound is on by default; the browser's permission for system notifications is asked on the first click.
  const [askable, setAskable] = useState(canAskToNotify);
  const t = useMessages().footer;
  const label = !on ? t.alertsOff : askable ? t.alertsAsk : t.alertsOn;
  return (
    <div className="cf-seg" role="group" aria-label={t.alerts}>
      <button
        type="button"
        aria-pressed={on}
        aria-label={label}
        title={label}
        onClick={() => {
          if (on && askable) {
            void askToNotify().finally(() => setAskable(canAskToNotify()));
            return;
          }
          setOn(!on);
          void setAlertsOn(!on).finally(() => setAskable(canAskToNotify()));
        }}
      >
        <Icon name={on ? 'bell' : 'bellSlash'} />
      </button>
    </div>
  );
}

// Each language is named in itself, so someone who reads only one of them still finds theirs.
const LANG_OPTIONS: { value: Lang; short: string; name: string }[] = [
  { value: 'en', short: 'EN', name: 'English' },
  { value: 'es', short: 'ES', name: 'Español' },
];

function LangSwitch() {
  const lang = useLang();
  const t = useMessages().footer;
  return (
    <div className="cf-seg" role="group" aria-label={t.language}>
      {LANG_OPTIONS.map((option) => (
        <button
          key={option.value}
          type="button"
          lang={option.value}
          aria-pressed={lang === option.value}
          aria-label={option.name}
          title={option.name}
          onClick={() => setLang(option.value)}
        >
          {option.short}
        </button>
      ))}
    </div>
  );
}
