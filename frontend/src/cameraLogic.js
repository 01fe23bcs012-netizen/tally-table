// Turns raw object detections (from the AI model, about twice a second)
// into a few meaningful events. Pure logic - no camera, no network.
//
// Detections look like: { class: 'person' | 'cell phone' | 'pizza' | ..., score, bbox: [x, y, w, h] }

export const FOOD_CLASSES = ['pizza', 'bowl', 'sandwich', 'cake', 'hot dog', 'donut', 'cup', 'wine glass', 'bottle'];

const center = ([x, y, w, h]) => [x + w / 2, y + h / 2];
function near(inner, outer, pad = 0.25) {
  const [cx, cy] = center(inner);
  const [x, y, w, h] = outer;
  return cx >= x - w * pad && cx <= x + w * (1 + pad) && cy >= y - h * pad && cy <= y + h * (1 + pad);
}

/** Phone use: a phone held near a person for at least minSeconds (short gaps are ignored). */
export class PhoneTracker {
  constructor({ minSeconds = 5, gapMs = 3000, maxSeconds = 300 } = {}) {
    Object.assign(this, { minSeconds, gapMs, maxSeconds, active: false, start: 0, last: 0, best: 0 });
  }
  update(dets, t) {
    const people = dets.filter((d) => d.class === 'person' && d.score >= 0.5);
    const phones = dets.filter((d) => d.class === 'cell phone' && d.score >= 0.45 && people.some((p) => near(d.bbox, p.bbox)));
    const out = [];
    if (phones.length) {
      this.personBox = (people.find((p) => near(phones[0].bbox, p.bbox)) || {}).bbox;   // whose hand is it in
      if (!this.active) Object.assign(this, { active: true, start: t, best: 0 });
      this.last = t;
      this.best = Math.max(this.best, ...phones.map((p) => p.score));
      if ((t - this.start) / 1000 >= this.maxSeconds) out.push(this._close(true));   // very long use: report, keep watching
    } else if (this.active && t - this.last > this.gapMs) {
      out.push(this._close(false));
    }
    return out.filter(Boolean);
  }
  _close(keepGoing) {
    const durationS = Math.round((this.last - this.start) / 1000);
    const e = durationS >= this.minSeconds
      ? { type: 'PHONE_USE', durationS, confidence: this.best, at: new Date(this.start).toISOString() } : null;
    if (keepGoing) Object.assign(this, { start: this.last, best: 0 }); else this.active = false;
    return e;
  }
  get phoneNow() { return this.active; }
}

/**
 * Kitchen pass: counts plates / pizzas waiting on the pass. When the
 * smoothed count of a food type DROPS, that many were picked up and
 * carried out -> FOOD_OUT. The median of the last few frames stops one
 * missed detection from being counted as food leaving.
 */
export class FoodPassCounter {
  constructor({ window = 5, minScore = 0.45 } = {}) {
    Object.assign(this, { window, minScore, hist: new Map(), stable: new Map() });
  }
  update(dets) {
    const counts = new Map(FOOD_CLASSES.map((c) => [c, 0]));
    for (const d of dets) if (counts.has(d.class) && d.score >= this.minScore) counts.set(d.class, counts.get(d.class) + 1);
    const out = [];
    for (const [label, n] of counts) {
      const h = [...(this.hist.get(label) || []), n].slice(-this.window);
      this.hist.set(label, h);
      if (h.length < this.window) continue;
      const med = [...h].sort((a, b) => a - b)[Math.floor(h.length / 2)];
      const prev = this.stable.has(label) ? this.stable.get(label) : med;
      if (med < prev) out.push({ type: 'FOOD_OUT', label, qty: prev - med, at: new Date().toISOString() });
      this.stable.set(label, med);
    }
    return out;
  }
  get onPass() { return [...this.stable.values()].reduce((a, b) => a + b, 0); }
}

/** People count: one average per minute (for staffing; never identifies anyone). */
export class PeopleSampler {
  constructor(periodMs = 60000) { Object.assign(this, { periodMs, sum: 0, n: 0, since: 0, now: 0 }); }
  update(dets, t) {
    this.now = dets.filter((d) => d.class === 'person' && d.score >= 0.5).length;
    if (!this.since) this.since = t;
    this.sum += this.now; this.n += 1;
    if (t - this.since >= this.periodMs) {
      const e = { type: 'PEOPLE_COUNT', people: this.sum / this.n, at: new Date(this.since).toISOString() };
      Object.assign(this, { sum: 0, n: 0, since: t });
      return [e];
    }
    return [];
  }
}
