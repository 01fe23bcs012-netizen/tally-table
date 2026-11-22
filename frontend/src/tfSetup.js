// Starts TensorFlow.js once, on the best engine this device has:
//   webgl (GPU, fastest) -> wasm (WebAssembly, no GPU needed) -> cpu (slowest)
let ready = null;

export function initTf() {
  if (!ready) {
    ready = (async () => {
      const tf = await import('@tensorflow/tfjs');
      const wasm = await import('@tensorflow/tfjs-backend-wasm');
      wasm.setWasmPaths('/tfjs-wasm/');
      for (const backend of ['webgl', 'wasm', 'cpu']) {
        try {
          if (await tf.setBackend(backend)) { await tf.ready(); console.info(`TensorFlow.js running on ${backend}`); return tf; }
        } catch { /* try the next one */ }
      }
      throw new Error('This browser cannot run the AI models');
    })();
  }
  return ready;
}
