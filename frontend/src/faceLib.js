// Face recognition helpers. Everything runs in the browser.
//   detectFaces(video) -> [{ box, descriptor }]   descriptor = 128 numbers
//   matchFace(descriptor, profiles) -> { userId, name, distance } or unknown
import { initTf } from './tfSetup.js';

let faceapi = null;

export async function loadFaceModels() {
  if (window.__ttMockFaces) return window.__ttMockFaces;                 // automated tests only
  if (faceapi) return faceapi;
  await initTf();                                                        // shared TensorFlow.js, best engine
  const mod = await import('@vladmandic/face-api/dist/face-api.esm-nobundle.js');
  const f = mod.default || mod;
  await Promise.all([
    f.nets.tinyFaceDetector.loadFromUri('/models'),
    f.nets.faceLandmark68TinyNet.loadFromUri('/models'),
    f.nets.faceRecognitionNet.loadFromUri('/models'),
  ]);
  faceapi = f;
  return f;
}

export async function detectFaces(video) {
  const f = await loadFaceModels();
  if (f.detectFaces) return f.detectFaces(video);                        // mock
  const res = await f.detectAllFaces(video, new f.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.5 }))
    .withFaceLandmarks(true).withFaceDescriptors();
  return res.map((r) => ({ box: [r.detection.box.x, r.detection.box.y, r.detection.box.width, r.detection.box.height],
                           score: r.detection.score, descriptor: Array.from(r.descriptor) }));
}

/** Euclidean distance between two 128-number face descriptors. */
export function distance(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i += 1) { const d = a[i] - b[i]; s += d * d; }
  return Math.sqrt(s);
}

/** Nearest enrolled person. Below THRESHOLD = same person; otherwise unknown. */
export const THRESHOLD = 0.5;
export function matchFace(descriptor, profiles) {
  let best = { userId: null, name: 'Unknown', distance: Infinity };
  for (const p of profiles) {
    for (const d of p.descriptors) {
      const dist = distance(descriptor, d);
      if (dist < best.distance) best = { userId: p.userId, name: p.name, distance: dist };
    }
  }
  return best.distance < THRESHOLD ? best : { userId: null, name: 'Unknown', distance: best.distance };
}
