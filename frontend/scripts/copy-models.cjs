// Copies the three small face models the app needs from the face-api
// package into public/models, so face recognition works with no internet.
const fs = require('fs');
const path = require('path');
const src = path.join(__dirname, '..', 'node_modules', '@vladmandic', 'face-api', 'model');
const dst = path.join(__dirname, '..', 'public', 'models');
const files = ['tiny_face_detector_model', 'face_landmark_68_tiny_model', 'face_recognition_model']
  .flatMap((m) => [`${m}-weights_manifest.json`, `${m}.bin`]);
if (!fs.existsSync(src)) { console.log('face-api not installed yet - skipping model copy'); process.exit(0); }
fs.mkdirSync(dst, { recursive: true });
for (const f of files) fs.copyFileSync(path.join(src, f), path.join(dst, f));
console.log(`copied ${files.length} face model files to public/models`);

// TensorFlow's WebAssembly engine, used when the device has no GPU (WebGL).
const wsrc = path.join(__dirname, '..', 'node_modules', '@tensorflow', 'tfjs-backend-wasm', 'dist');
const wdst = path.join(__dirname, '..', 'public', 'tfjs-wasm');
if (fs.existsSync(wsrc)) {
  fs.mkdirSync(wdst, { recursive: true });
  const wasm = fs.readdirSync(wsrc).filter((f) => f.endsWith('.wasm'));
  for (const f of wasm) fs.copyFileSync(path.join(wsrc, f), path.join(wdst, f));
  console.log(`copied ${wasm.length} WebAssembly files to public/tfjs-wasm`);
}
