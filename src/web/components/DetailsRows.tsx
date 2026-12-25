import { text } from '../messages';
import { useMessages } from '../lang';
import type { PaymentDetailsView } from '../trade';

// The seller's payment details as labelled rows: for the buyer who pays and, in a dispute, for the arbiter. Straight on
// the card's body: a box of its own inside the card would only add a frame and its padding.
export function DetailsRows({ view }: { view: PaymentDetailsView }) {
  const t = useMessages().tradePage;
  if (view.kind === 'text') {
    return (
      <div>
        <dl className="cf-dl">
          <dt>{t.payTo}</dt>
          <dd style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{view.text}</dd>
        </dl>
      </div>
    );
  }
  const { notice: _notice, method, reference, ...rest } = view.fields;
  const detailLabels = text().seller.detailLabels;
  return (
    <dl className="cf-dl">
      {method !== undefined && (
        <>
          <dt>{t.method}</dt>
          <dd>{String(method)}</dd>
        </>
      )}
      {reference !== undefined && (
        <>
          <dt>{t.reference}</dt>
          <dd>
            <span className="cf-mono">{String(reference)}</span>
          </dd>
        </>
      )}
      {Object.entries(rest).map(([label, value]) => (
        <span key={label} style={{ display: 'contents' }}>
          {/* The seller's browser writes the field names in English; known ones are shown in the reader's language. */}
          <dt>{detailLabels[label] ?? label}</dt>
          <dd>{String(value)}</dd>
        </span>
      ))}
    </dl>
  );
}
