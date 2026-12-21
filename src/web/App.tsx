import { lazy, type ComponentType } from 'react';
import { Navigate, Route, Routes } from 'react-router';
import { Shell } from './components/Shell';
import { Landing } from './pages/Landing';
import { NotFound } from './pages/NotFound';

// The front page is in the first download; every other page is fetched when it is first opened, so a visitor on a
// phone does not wait for the trade, offer and arbiter screens (and the contract code they bring) to see the front page.
const page = <K extends string>(load: () => Promise<Record<K, ComponentType>>, name: K) =>
  lazy(() => load().then((m) => ({ default: m[name] })));
const About = page(() => import('./pages/About'), 'About');
const Arbiter = page(() => import('./pages/Arbiter'), 'Arbiter');
const ArbiterList = page(() => import('./pages/ArbiterList'), 'ArbiterList');
const Chats = page(() => import('./pages/Chats'), 'Chats');
const CreateOffer = page(() => import('./pages/CreateOffer'), 'CreateOffer');
const DevComponents = page(() => import('./pages/DevComponents'), 'DevComponents');
const DevSteps = page(() => import('./pages/DevSteps'), 'DevSteps');
const Home = page(() => import('./pages/Home'), 'Home');
const MyOffers = page(() => import('./pages/MyOffers'), 'MyOffers');
const MyTrades = page(() => import('./pages/MyTrades'), 'MyTrades');
const Offers = page(() => import('./pages/Offers'), 'Offers');
const Roadmap = page(() => import('./pages/Roadmap'), 'Roadmap');
const Take = page(() => import('./pages/Take'), 'Take');
const TradePage = page(() => import('./pages/TradePage'), 'TradePage');
const Welcome = page(() => import('./pages/Welcome'), 'Welcome');
const Transparency = page(() => import('./pages/Transparency'), 'Transparency');
import { PageSkeleton } from './components/States';
import { useWallet } from './wallet';

// "/" is the front page for a visitor and Home for a connected wallet. While a saved wallet reconnects, neither
// is drawn, so a returning person does not see the front page for a moment first.
function Front() {
  const { status } = useWallet();
  if (status === 'connected') return <Home />;
  if (status === 'connecting') return <PageSkeleton />;
  return <Landing />;
}

// Every route from the design handoff, and a not-found page for any other address.
export function App() {
  return (
    <Routes>
      <Route element={<Shell />}>
        <Route index element={<Front />} />
        <Route path="welcome" element={<Welcome />} />
        <Route path="offers" element={<Offers />} />
        <Route path="offers/new" element={<CreateOffer />} />
        <Route path="offers/mine" element={<MyOffers />} />
        <Route path="offers/:offerTxid" element={<Take />} />
        <Route path="trade/:id" element={<TradePage />} />
        <Route path="trade/:id/arbiter" element={<Arbiter />} />
        <Route path="arbiter" element={<ArbiterList />} />
        <Route path="trades" element={<MyTrades />} />
        <Route path="chats" element={<Chats />} />
        <Route path="about" element={<About />} />
        {/* The design's Help FAQ lives at the end of About. */}
        <Route path="help" element={<Navigate to="/about" replace />} />
        <Route path="transparency" element={<Transparency />} />
        <Route path="roadmap" element={<Roadmap />} />
        {import.meta.env.DEV && <Route path="dev/components" element={<DevComponents />} />}
        {import.meta.env.DEV && <Route path="dev/steps" element={<DevSteps />} />}
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}
