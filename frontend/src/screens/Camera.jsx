import React, { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { PhoneTracker, FoodPassCounter, PeopleSampler } from '../cameraLogic.js';
import { detectFaces, loadFaceModels, matchFace } from '../faceLib.js';
import { initTf } from '../tfSetup.js';

// The AI model (TensorFlow.js COCO-SSD) runs here, in the browser. Video
// frames never leave this device - only small event rows are sent.
async function loadDetector() {
  if (window.__ttMockDetector) return window.__ttMockDetector;          // automated tests only
  await initTf();                                                         // GPU if available, else WebAssembly / CPU
  const cocoSsd = await import('@tensorflow-models/coco-ssd');
  return cocoSsd.load({ base: 'lite_mobilenet_v2' });
}

const MODES = {
  staff_area: ['Staff area', 'Counts people and notices when a phone is used for 5 seconds or more.'],
  kitchen_pass: ['Kitchen pass', 'Point it at the counter where plates wait for the waiter. Counts food carried out, to compare with what was marked served.'],
};

export default function Camera({ notify }) {
  const video = useRef(null);
  const img = useRef(null);            // MJPEG streams are shown in an <img>
  const canvas = useRef(null);
  const run = useRef({ on: false });
  const saved = (() => { try { return JSON.parse(localStorage.getItem('tt_camera') || '{}'); } catch { return {}; } })();
  const [name, setName] = useState(saved.name || 'Kitchen pass cam');
  const [source, setSource] = useState(saved.source || 'device');        // device = this laptop/phone camera, cctv = stream URL
  const [url, setUrl] = useState(saved.url || 'http://localhost:1984/api/stream.mp4?src=kitchen_pass');
  const [autoStart, setAutoStart] = useState(!!saved.autoStart);
  const [mode, setMode] = useState('kitchen_pass');
  const [status, setStatus] = useState('idle');   // idle | loading | watching | error
  const [live, setLive] = useState({ people: 0, phone: false, onPass: 0, phoneEvents: 0, foodOut: 0, sent: 0 });
  const [error, setError] = useState('');
  const [recognise, setRecognise] = useState(true);
  const [inView, setInView] = useState([]);

  useEffect(() => {
    if (saved.autoStart) start();                     // CCTV PC restarted -> resume watching on its own
    return () => stop(true);
  }, []);
  useEffect(() => {
    try { localStorage.setItem('tt_camera', JSON.stringify({ name, source, url, autoStart, mode, recognise })); } catch { /* ignore */ }
  }, [name, source, url, autoStart, mode, recognise]);

  async function start() {
    setError(''); setStatus('loading');
    try {
      let stream = null;
      if (source === 'cctv') await openCctv();
      else {
        stream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480 }, audio: false });
        video.current.srcObject = stream;
        await video.current.play();
      }
      const model = await loadDetector();
      let profiles = [];
      if (recognise) {
        profiles = await api('/camera/faces');
        if (profiles.length) await loadFaceModels();
      }
      const r = run.current;
      Object.assign(r, { on: true, stream, model, mode, queue: [], phone: new PhoneTracker(), food: new FoodPassCounter(),
                         people: new PeopleSampler(), stats: { phoneEvents: 0, foodOut: 0, sent: 0 },
                         profiles, faces: [], presence: new Map(), tick: 0, phoneUser: null });
      if (recognise && !profiles.length) notify('No one has recorded their face yet - recognition is off', true);
      try { r.wake = await navigator.wakeLock?.request('screen'); } catch { /* not supported */ }
      setStatus('watching');
      startWatchdog();
      r.flush = setInterval(flush, 10000);
      loop();
    } catch (e) {
      setStatus('error');
      setError(source === 'cctv' ? `Could not open the CCTV stream: ${e.message}. Check that go2rtc is running, the URL is right, "origin: '*'" is set, and the camera sends H.264 (not H.265).`
        : e.name === 'NotAllowedError' ? 'Camera permission was refused. Allow the camera for this site and try again.'
        : `Could not start: ${e.message}`);
      stop(true);
    }
  }

  async function loop() {
    const r = run.current;
    while (r.on) {
      const t = Date.now();
      let dets = [];
      if (frameReady()) { try { dets = await r.model.detect(frame()); } catch { /* skip this frame */ } }
      if (!r.on) break;
      r.tick += 1;
      if (r.profiles.length && r.tick % 2 === 0 && frameReady()) {   // faces about once a second
        try {
          r.faces = (await detectFaces(frame())).map((f) => ({ ...f, match: matchFace(f.descriptor, r.profiles) }));
        } catch { r.faces = []; }
        const minute = Math.floor(t / 60000);
        for (const f of r.faces) {                              // one PRESENCE event per person per minute
          const k = `${f.match.userId || 'unknown'}`;
          if (r.presence.get(k) !== minute) {
            r.presence.set(k, minute);
            r.queue.push({ type: 'PRESENCE', userId: f.match.userId || undefined, label: f.match.userId ? null : 'unknown',
                           confidence: Math.max(0, 1 - f.match.distance), at: new Date(minute * 60000).toISOString() });
          }
        }
        setInView(r.faces.map((f) => f.match.name));
      }
      const phoneEvents = r.mode === 'staff_area' ? r.phone.update(dets, t) : [];
      if (r.phone.phoneNow && r.phone.personBox) {             // who is holding the phone?
        const holder = r.faces.find((f) => f.match.userId && inside(f.box, r.phone.personBox));
        if (holder) r.phoneUser = holder.match.userId;
      }
      for (const e of phoneEvents) { if (r.phoneUser) e.userId = r.phoneUser; }
      if (!r.phone.phoneNow) r.phoneUser = null;
      const events = [...r.people.update(dets, t), ...phoneEvents, ...(r.mode === 'kitchen_pass' ? r.food.update(dets) : [])];
      for (const e of events) {
        r.queue.push(e);
        if (e.type === 'PHONE_USE') r.stats.phoneEvents += 1;
        if (e.type === 'FOOD_OUT') r.stats.foodOut += e.qty;
      }
      draw(dets);
      setLive({ people: r.people.now, phone: r.phone.phoneNow, onPass: r.food.onPass, ...r.stats });
      await new Promise((res) => setTimeout(res, Math.max(0, 500 - (Date.now() - t))));   // about 2 checks a second
    }
  }

  function inside([fx, fy, fw, fh], [x, y, w, h]) {
    const cx = fx + fw / 2, cy = fy + fh / 2;
    return cx >= x && cx <= x + w && cy >= y && cy <= y + h;
  }

  function draw(dets) {
    const c = canvas.current, v = frame();
    if (!c || !v) return;
    c.width = v.videoWidth || v.naturalWidth || 640; c.height = v.videoHeight || v.naturalHeight || 480;
    const g = c.getContext('2d');
    g.clearRect(0, 0, c.width, c.height);
    g.lineWidth = 3; g.font = '600 15px Figtree, sans-serif';
    for (const d of dets) {
      if (d.score < 0.45) continue;
      const [x, y, w, h] = d.bbox;
      g.strokeStyle = d.class === 'cell phone' ? '#e5484d' : d.class === 'person' ? '#f0b845' : '#3ddc84';
      g.strokeRect(x, y, w, h);
      g.fillStyle = g.strokeStyle;
      g.fillText(`${d.class} ${Math.round(d.score * 100)}%`, x + 4, Math.max(16, y - 6));
    }
    for (const f of run.current.faces || []) {                 // recognised faces with names
      const [x, y, w, h] = f.box;
      g.strokeStyle = f.match.userId ? '#5fb3ff' : '#ffffff';
      g.strokeRect(x, y, w, h);
      g.fillStyle = 'rgba(0,0,0,.6)'; g.fillRect(x, y + h, Math.max(w, 110), 22);
      g.fillStyle = '#fff'; g.fillText(f.match.name, x + 5, y + h + 16);
    }
  }

  async function flush() {
    const r = run.current;
    if (!r.queue || !r.queue.length) return;
    const batch = r.queue.splice(0, r.queue.length);
    try {
      const res = await api('/camera/events', { method: 'POST', body: { cameraName: name, mode: r.mode, events: batch } });
      r.stats.sent += res.saved;
      setLive((l) => ({ ...l, sent: r.stats.sent }));
    } catch { r.queue.unshift(...batch); }                  // keep them and retry next time
  }

  // CCTV: play the stream go2rtc makes from the camera's RTSP feed. crossOrigin
  // lets the AI read the frames (go2rtc must send CORS headers: api origin "*").
  const isMjpeg = () => source === 'cctv' && /mjpe?g/i.test(url);
  const frame = () => (isMjpeg() ? img.current : video.current);       // whatever element shows the picture

  async function openCctv() {
    if (isMjpeg()) {                                  // MJPEG: works in every browser and with H.265 cameras
      const im = img.current;
      im.crossOrigin = 'anonymous';
      im.src = `${url}${url.includes('?') ? '&' : '?'}t=${Date.now()}`;
      for (let i = 0; i < 60 && !(im.naturalWidth > 0); i += 1) await new Promise((r) => setTimeout(r, 250));
      if (!(im.naturalWidth > 0)) throw new Error('no picture after 15 seconds');
      return;
    }
    const v = video.current;
    v.srcObject = null;
    v.crossOrigin = 'anonymous';
    v.muted = true;
    v.src = url;
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('no picture after 15 seconds')), 15000);
      v.onloadeddata = () => { clearTimeout(t); resolve(); };
      v.onerror = () => { clearTimeout(t); reject(new Error('the stream could not be played')); };
    });
    await v.play();
  }

  function pixelSignature(el) {                      // changes whenever the picture changes
    try {
      const c = document.createElement('canvas'); c.width = 16; c.height = 12;
      const g = c.getContext('2d'); g.drawImage(el, 0, 0, 16, 12);
      return g.getImageData(0, 0, 16, 12).data.reduce((a, b) => (a * 31 + b) % 1000000007, 7);
    } catch { return 'broken'; }                      // a broken stream counts as frozen
  }
  const frameReady = () => {
    const el = frame();
    return isMjpeg() ? el.complete && el.naturalWidth > 0 : el.readyState >= 2;
  };

  // Watchdog: if a CCTV picture freezes (network blip, NVR reboot), reconnect.
  function startWatchdog() {
    const r = run.current;
    r.lastTime = -1; r.stuck = 0;
    r.watch = setInterval(async () => {
      if (!r.on || source !== 'cctv') return;
      const now = isMjpeg() ? (frameReady() ? pixelSignature(img.current) : 'broken') : video.current.currentTime;
      r.stuck = now === r.lastTime || now === 'broken' ? r.stuck + 1 : 0;
      r.lastTime = now;
      if (r.stuck >= 2) {                              // frozen for ~20 seconds
        r.stuck = 0;
        setError('CCTV picture froze - reconnecting…');
        try { await openCctv(); setError(''); r.reconnects = (r.reconnects || 0) + 1; }
        catch { setError('CCTV stream is down - trying again every 20 seconds…'); }
      }
    }, 10000);
  }

  function stop(silent) {
    const r = run.current;
    if (r.on) flush();
    r.on = false;
    clearInterval(r.flush);
    r.stream?.getTracks().forEach((tr) => tr.stop());
    clearInterval(r.watch);
    if (video.current && video.current.src) { video.current.pause(); video.current.removeAttribute('src'); video.current.load(); }
    if (img.current && img.current.getAttribute('src')) img.current.removeAttribute('src');
    r.wake?.release?.();
    if (!silent) setStatus('idle');
  }

  const watching = status === 'watching';
  return (
    <>
      <h1>Camera supervisor</h1>
      <p className="lead">Use this device's camera or one of your existing CCTV cameras. The AI runs on this device; <b>no video is recorded or uploaded</b> — only small events (time, what was noticed, how long). Tell your staff where cameras are and what they check.</p>
      <div className="camgrid">
        <div className="camview">
          <video ref={video} playsInline muted style={{ display: isMjpeg() ? 'none' : 'block' }} />
          <img ref={img} alt="" crossOrigin="anonymous" className="camimg" style={{ display: isMjpeg() ? 'block' : 'none' }} />
          <canvas ref={canvas} />
          {!watching && <div className="camidle">{status === 'loading' ? 'Starting the camera and loading the AI model…' : 'Camera is off'}</div>}
          {watching && <span className="rec"><i />Watching · {name}</span>}
        </div>
        <div className="panel">
          <label className="field">Camera name<input value={name} disabled={watching} onChange={(e) => setName(e.target.value)} /></label>
          <label className="field" style={{ marginTop: 10 }}>Video source
            <select value={source} disabled={watching} onChange={(e) => setSource(e.target.value)}>
              <option value="device">This device's camera</option>
              <option value="cctv">Existing CCTV camera (via go2rtc)</option>
            </select></label>
          {source === 'cctv' && (
            <label className="field" style={{ marginTop: 10 }}>CCTV stream address
              <input value={url} disabled={watching} onChange={(e) => setUrl(e.target.value)} spellCheck={false} />
              <span className="meta" style={{ fontWeight: 400 }}>From go2rtc on the restaurant PC. H.264 camera: …/api/stream.mp4?src=kitchen_pass · H.265 camera or picture won't play: …/api/stream.mjpeg?src=kitchen_pass_mjpeg (add the _mjpeg line in go2rtc)</span>
            </label>)}
          <label className="field" style={{ marginTop: 10 }}>What should it watch?
            <select value={mode} disabled={watching} onChange={(e) => setMode(e.target.value)}>
              {Object.entries(MODES).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</select></label>
          <p className="meta">{MODES[mode][1]}</p>
          <label className="row" style={{ gap: 8, margin: '4px 0 12px', cursor: 'pointer' }}>
            <input type="checkbox" checked={recognise} disabled={watching} onChange={(e) => setRecognise(e.target.checked)} />
            <span>Recognise staff faces (only people who recorded their face with consent)</span>
          </label>
          <label className="row" style={{ gap: 8, margin: '0 0 12px', cursor: 'pointer' }}>
            <input type="checkbox" checked={autoStart} onChange={(e) => setAutoStart(e.target.checked)} />
            <span>Start automatically when this page opens (for a 24/7 camera PC)</span>
          </label>
          {error && <div className="formerr" style={{ marginBottom: 10 }}>{error}</div>}
          {watching
            ? <button className="btn big warn" onClick={() => stop()}>Stop camera</button>
            : <button className="btn big" disabled={status === 'loading'} onClick={start}>{status === 'loading' ? 'Starting…' : 'Start camera'}</button>}
          <div className="stats" style={{ marginTop: 16, gridTemplateColumns: '1fr 1fr' }}>
            <div className="stat"><b className="num">{live.people}</b><span>People in view</span></div>
            {mode === 'staff_area'
              ? <div className={`stat ${live.phone ? 'alert' : ''}`}><b>{live.phone ? 'Yes' : 'No'}</b><span>Phone in use now</span></div>
              : <div className="stat"><b className="num">{live.onPass}</b><span>Plates waiting on pass</span></div>}
            {mode === 'staff_area'
              ? <div className="stat"><b className="num">{live.phoneEvents}</b><span>Phone-use events</span></div>
              : <div className="stat"><b className="num">{live.foodOut}</b><span>Food carried out</span></div>}
            <div className="stat"><b className="num">{live.sent}</b><span>Events saved</span></div>
          </div>
          {watching && recognise && (
            <p className="meta" style={{ marginBottom: 0 }}>In view now: {inView.length ? inView.join(', ') : 'no faces'}</p>)}
        </div>
      </div>
    </>
  );
}
