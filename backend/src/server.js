// TallyTable API server
require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');
const { loadPermissions } = require('./engines/e1-access/rbac');

const app = express();
app.use(cors());
app.use(express.json());
app.use('/api', require('./routes/api'));

// Serve the built React app if it exists (frontend/dist)
const dist = path.join(__dirname, '..', '..', 'frontend', 'dist');
app.use(express.static(dist));
app.get(/^\/(?!api).*/, (req, res, next) => res.sendFile(path.join(dist, 'index.html'), (e) => e && next()));

// Central error handler: turn errors into clear JSON messages
app.use((err, req, res, _next) => {
  let status = err.status || 500;
  let message = err.message;
  if (err.errno === 1644) status = 409;                 // SIGNAL from a trigger (business rule)
  if (err.errno === 3819) { status = 400; message = 'Value breaks a database rule: ' + err.message; } // CHECK
  if (err.errno === 1062) { status = 409; message = 'Duplicate entry'; }
  if (status === 500) console.error(err);
  res.status(status).json({ error: message, ...(err.code && typeof err.code === 'string' && !err.errno ? { code: err.code } : {}), ...(err.unavailable ? { unavailable: err.unavailable } : {}) });
});

const PORT = Number(process.env.PORT || 4000);
loadPermissions()
  .then(() => app.listen(PORT, '0.0.0.0', () => {     // 0.0.0.0 = reachable from phones on the same Wi-Fi
    console.log(`TallyTable API on http://localhost:${PORT}`);
    for (const url of require('./lanUrls')(PORT)) console.log(`On your phone (same Wi-Fi): ${url}`);
    require('./engines/e5-audit/dayReportService').startScheduler();
    require('./engines/e2-orders/tableSessionService').startScheduler();
  }))
  .catch((e) => { console.error('Could not start - is MySQL running and the database set up?\n', e.message); process.exit(1); });

module.exports = app;
