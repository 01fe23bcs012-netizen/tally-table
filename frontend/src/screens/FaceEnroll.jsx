import React, { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { detectFaces, loadFaceModels } from '../faceLib.js';

const SAMPLES = 5;

/** "Record my face": each person enrols their own face, with consent. */
export default function FaceEnroll({ onClose, notify }) {
  const video = useRef(null);
  const stream = useRef(null);
  const [status, setStatus] = useState(null);
  const [consent, setConsent] = useState(false);
  const [step, setStep] = useState('intro');       // intro | recording | done
  const [got, setGot] = useState(0);
  const [hint, setHint] = useState('');

  useEffect(() => { api('/me/face').then(setStatus).catch((e) => notify(e.message, true)); return stopCam; }, []);
  function stopCam() { stream.current?.getTracks().forEach((t) => t.stop()); }

  async function record() {
    setStep('recording'); setGot(0); setHint('Starting camera…');
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480 }, audio: false });
      video.current.srcObject = stream.current; await video.current.play();
      setHint('Loading face models…'); await loadFaceModels();
      const samples = [];
      const tips = ['Look straight at the camera', 'Turn slightly to the left', 'Turn slightly to the right', 'Tilt your chin up a little', 'Look straight again'];
      while (samples.length < SAMPLES) {
        setHint(tips[samples.length]);
        await new Promise((r) => setTimeout(r, 900));
        const faces = await detectFaces(video.current);
        if (faces.length !== 1) { setHint(faces.length ? 'Only one person in view, please' : 'Move closer - no face found'); continue; }
        samples.push(faces[0].descriptor); setGot(samples.length);
      }
      stopCam();
      await api('/me/face', { method: 'PUT', body: { descriptors: samples, consent: true } });
      setStep('done'); setStatus({ enrolled: true, samples: SAMPLES }); notify('Face recorded - cameras can now recognise you');
    } catch (e) {
      stopCam(); setStep('intro');
      notify(e.name === 'NotAllowedError' ? 'Camera permission was refused' : e.message, true);
    }
  }
  async function remove() {
    if (!window.confirm('Delete your face data? Cameras will stop recognising you.')) return;
    try { await api('/me/face', { method: 'DELETE' }); setStatus({ enrolled: false }); notify('Face data deleted'); } catch (e) { notify(e.message, true); }
  }

  return (
    <div className="modal-back" role="dialog" aria-modal="true" aria-labelledby="face-title" onClick={(e) => e.target === e.currentTarget && step !== 'recording' && onClose()}>
      <div className="modal" style={{ width: 'min(560px, 100%)' }}>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h2 id="face-title" style={{ margin: 0 }}>Face recognition</h2>
          {step !== 'recording' && <button className="btn ghost small" onClick={onClose}>Close</button>}
        </div>
        {step === 'recording' ? (
          <div style={{ marginTop: 14 }}>
            <div className="faceview"><video ref={video} playsInline muted /><div className="faceguide" /></div>
            <div className="bar" style={{ marginTop: 12 }}><i style={{ width: `${(got / SAMPLES) * 100}%` }} /></div>
            <p className="lead" style={{ margin: '10px 0 0', textAlign: 'center' }}><b>{hint}</b> · {got} of {SAMPLES}</p>
          </div>
        ) : (<>
          <p className="lead" style={{ margin: '12px 0 14px' }}>Record your face so the supervisor cameras can recognise you and show your time on the floor in the day report.</p>
          <div className="panel" style={{ marginBottom: 14 }}>
            <b>How your face data is handled</b>
            <ul className="meta" style={{ margin: '8px 0 0', paddingLeft: 18, lineHeight: 1.6 }}>
              <li>No photo is saved. Your face is turned into 128 numbers on this device, and only those numbers are stored.</li>
              <li>It is used only to recognise you on this restaurant's supervisor cameras.</li>
              <li>You can delete it here at any time, and the Owner can delete it too.</li>
            </ul>
          </div>
          {!window.isSecureContext && <div className="formerr" style={{ marginBottom: 12 }}>The camera needs a secure (https://) connection, so faces cannot be recorded on a phone over Wi-Fi. Record your face on the main computer.</div>}
          {status && status.enrolled ? (
            <div className="chain ok">Your face is recorded ({status.samples} samples).</div>
          ) : (
            <label className="row" style={{ gap: 10, alignItems: 'flex-start', marginBottom: 14, cursor: 'pointer' }}>
              <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} style={{ marginTop: 3 }} />
              <span>I agree that my face data may be recorded and used to recognise me on the restaurant's supervisor cameras.</span>
            </label>)}
          <div className="row" style={{ justifyContent: 'flex-end', gap: 10 }}>
            {status && status.enrolled && <button className="btn ghost" onClick={remove}>Delete my face data</button>}
            {status && status.enrolled
              ? <button className="btn" onClick={() => { setConsent(true); record(); }}>Record again</button>
              : <button className="btn" disabled={!consent} onClick={record}>Record my face</button>}
          </div>
        </>)}
      </div>
    </div>
  );
}
