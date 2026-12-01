import { Button } from '../components/Button';
import { useMessages } from '../lang';

// Any address that matches no route, such as a mistyped link. Besides the start page, it offers the two pages a
// visitor most often came for, with the names they have in the header.
export function NotFound() {
  const m = useMessages();
  const t = m.notFound;
  return (
    <main className="s-main" data-narrow>
      <div className="s-pagehead">
        <h1 className="cf-display">{t.title}</h1>
        <p className="cf-muted">{t.body}</p>
      </div>
      <div className="s-actions">
        <Button variant="primary" to="/">
          {t.home}
        </Button>
        <Button to="/offers">{m.nav.offers}</Button>
        <Button variant="ghost" to="/about">
          {m.nav.about}
        </Button>
      </div>
    </main>
  );
}
