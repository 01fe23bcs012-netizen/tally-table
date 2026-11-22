// E4 - worker thread entry point.
// OS link: reconciliation is CPU work over thousands of rows. Running it
// in a separate worker thread keeps the main thread (which answers the
// Captain's and Chef's requests) responsive. The main thread sends a data
// snapshot as a message; the worker sends the flags back.
const { parentPort, workerData } = require('worker_threads');
const { runAll } = require('./reconcile');

const data = workerData;
data.billedItemIds = new Set(data.billedItemIds);
parentPort.postMessage(runAll(data));
