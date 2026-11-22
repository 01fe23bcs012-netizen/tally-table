// =====================================================================
// Face recognition - enrolment and matching data
//
// The camera device's browser detects a face and turns it into a
// "descriptor": 128 numbers that are close together for the same person
// and far apart for different people. Recognition = find the enrolled
// descriptor with the smallest Euclidean distance; if it is below 0.5 it
// is that person, otherwise "unknown". Only these numbers are stored -
// no photo - and only with the person's own consent.
// =====================================================================
const { pool, withTransaction } = require('../../config/db');

const httpError = (status, msg) => Object.assign(new Error(msg), { status });

function validDescriptors(d) {
  return Array.isArray(d) && d.length >= 3 && d.length <= 10 &&
    d.every((v) => Array.isArray(v) && v.length === 128 && v.every((x) => typeof x === 'number' && Number.isFinite(x) && Math.abs(x) < 2));
}

async function myFace(userId) {
  const [[f]] = await pool.query('SELECT JSON_LENGTH(descriptors) AS samples, consent_at, updated_at FROM face_profiles WHERE user_id=?', [userId]);
  return f ? { enrolled: true, samples: Number(f.samples), consentAt: f.consent_at, updatedAt: f.updated_at } : { enrolled: false };
}

async function enroll(user, { descriptors, consent }) {
  if (consent !== true) throw httpError(400, 'Face recognition needs your consent');
  if (!validDescriptors(descriptors)) throw httpError(400, 'Face samples are not valid - please record again');
  const rounded = descriptors.map((v) => v.map((x) => Math.round(x * 1e5) / 1e5));
  return withTransaction(user.id, async (conn) => {
    await conn.query(
      `INSERT INTO face_profiles (user_id, descriptors, consent_at) VALUES (?,?,NOW())
       ON DUPLICATE KEY UPDATE descriptors=VALUES(descriptors), consent_at=NOW()`, [user.id, JSON.stringify(rounded)]);
    await conn.query('CALL sp_audit(?,?,?,?)', ['FACE_ENROLLED', 'user', user.id, `${rounded.length} samples, consent given`]);
    return { enrolled: true, samples: rounded.length };
  });
}

async function remove(actor, userId, reason) {
  return withTransaction(actor.id, async (conn) => {
    const [r] = await conn.query('DELETE FROM face_profiles WHERE user_id=?', [userId]);
    await conn.query('CALL sp_audit(?,?,?,?)', ['FACE_DELETED', 'user', userId, reason]);
    return { removed: r.affectedRows };
  });
}

/** For the camera device: everyone's descriptors, to match faces locally. */
async function allForMatching() {
  const [rows] = await pool.query(
    `SELECT f.user_id, u.full_name, r.name AS role, f.descriptors
       FROM face_profiles f JOIN users u ON u.id=f.user_id JOIN roles r ON r.id=u.role_id WHERE u.active`);
  return rows.map((x) => ({ userId: x.user_id, name: x.full_name, role: x.role,
    descriptors: typeof x.descriptors === 'string' ? JSON.parse(x.descriptors) : x.descriptors }));
}

module.exports = { myFace, enroll, remove, allForMatching, validDescriptors };
