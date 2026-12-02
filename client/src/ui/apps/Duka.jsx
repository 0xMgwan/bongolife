// Bongo Duka: the real-money shop (bundles, boosts, instant help, pets) as a phone app.
import { AppHead } from '../Phone.jsx';
import { Shop } from '../Premium.jsx';
import { L } from '../../i18n.js';

export function Duka({ back, arg }) {
  return (
    <>
      <AppHead title={L('Bongo Duka 💎', 'Bongo Shop 💎')} onBack={back} />
      <div className="app-body"><Shop initial={typeof arg === 'string' ? arg : 'packs'} /></div>
    </>
  );
}
