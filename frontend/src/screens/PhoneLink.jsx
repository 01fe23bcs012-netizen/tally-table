import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { api } from '../api.js';

/** Shows a QR code with this computer's Wi-Fi address, so a phone can open TallyTable. */
export default function PhoneLink({ onClose }) {
  const [urls, setUrls] = useState(null);
  const [qr, setQr] = useState('');
  const [pick, setPick] = useState(0);
  const onPhone = !['localhost', '127.0.0.1'].includes(window.location.hostname);

  useEffect(() => {
    api('/network').then(({ addresses }) => {
      const port = window.location.port ? `:${window.location.port}` : '';
      setUrls(addresses.map((ip) => `http://${ip}${port}`));
    }).catch(() => setUrls([]));
  }, []);
  useEffect(() => {
    const u = onPhone ? window.location.origin : urls && urls[pick];
    if (u) QRCode.toDataURL(u, { width: 260, margin: 1, color: { dark: '#0f2e29', light: '#ffffff' } }).then(setQr);
  }, [urls, pick]);
  const url = onPhone ? window.location.origin : urls && urls[pick];

  return (
    <div className="modal-back" role="dialog" aria-modal="true" aria-labelledby="ph-title" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" style={{ width: 'min(440px, 100%)', textAlign: 'center' }}>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h2 id="ph-title" style={{ margin: 0 }}>Open on a phone</h2>
          <button className="btn ghost small" onClick={onClose}>Close</button>
        </div>
        {urls === null ? <p className="meta">Finding this computer's Wi-Fi address…</p> : !url ? (
          <div className="formerr" style={{ marginTop: 14 }}>This computer is not connected to a network. Connect it to the restaurant Wi-Fi and try again.</div>
        ) : (<>
          <p className="lead" style={{ margin: '12px 0' }}>Connect the phone to the <b>same Wi-Fi</b>, then scan this with its camera.</p>
          {qr && <img src={qr} alt={`QR code for ${url}`} className="qr" />}
          <p className="num" style={{ fontSize: 18, fontWeight: 700, margin: '10px 0 4px' }}>{url}</p>
          <p className="meta">or type this address into the phone's browser</p>
          {!onPhone && urls.length > 1 && (
            <div className="row" style={{ justifyContent: 'center' }}>
              {urls.map((u, i) => <button key={u} className={`btn small ${i === pick ? '' : 'ghost'}`} onClick={() => setPick(i)}>{u.replace('http://', '')}</button>)}
            </div>)}
          <div className="panel" style={{ textAlign: 'left', marginTop: 14 }}>
            <b>Make it an app</b>
            <p className="meta" style={{ margin: '6px 0 0' }}>iPhone (Safari): Share → <b>Add to Home Screen</b>. Android (Chrome): ⋮ menu → <b>Add to Home screen</b>. It then opens full-screen like an app.</p>
          </div>
        </>)}
      </div>
    </div>
  );
}
