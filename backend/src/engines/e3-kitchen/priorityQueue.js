// =====================================================================
// E3 KITCHEN SCHEDULING - binary max-heap priority queue with AGING
//
// OS link: this is priority scheduling. Without aging, a low-priority
// order (e.g. takeaway) could be overtaken forever by new dine-in orders
// = STARVATION. Aging raises priority the longer an order waits.
//
//   effectivePriority(now) = base(type) + AGING_RATE × (now − enqueuedAt)
//
// Trick that keeps the heap valid: every order ages at the SAME rate, so
//   effectivePriority(now) = [base − AGING_RATE × enqueuedAt] + AGING_RATE × now
// The part in brackets never changes, and "+ AGING_RATE × now" is the same
// for everyone. So we can order the heap by the fixed key
//   key = base − AGING_RATE × enqueuedAt
// and the order is identical to ordering by effective priority at any time.
//
// Complexity: push O(log n), pop O(log n), peek O(1), heapify O(n).
// =====================================================================

// Head start in seconds: a dine-in order counts as if it had already
// waited 5 minutes more than a takeaway order.
const BASE_PRIORITY = { dine_in: 300, delivery: 180, takeaway: 0 };
const AGING_RATE = 1; // +1 priority point per second waited

function keyFor(orderType, enqueuedAtMs) {
  return (BASE_PRIORITY[orderType] ?? 0) - AGING_RATE * (enqueuedAtMs / 1000);
}

class MaxHeap {
  constructor(items = [], keyFn = (x) => x.key) {
    this.keyFn = keyFn;
    this.a = items.slice();
    // heapify: sift down from the last parent -> O(n)
    for (let i = (this.a.length >> 1) - 1; i >= 0; i--) this._down(i);
  }
  get size() { return this.a.length; }
  peek() { return this.a[0]; }
  push(x) { this.a.push(x); this._up(this.a.length - 1); }
  pop() {
    if (!this.a.length) return undefined;
    const top = this.a[0], last = this.a.pop();
    if (this.a.length) { this.a[0] = last; this._down(0); }
    return top;
  }
  _gt(i, j) { return this.keyFn(this.a[i]) > this.keyFn(this.a[j]); }
  _swap(i, j) { [this.a[i], this.a[j]] = [this.a[j], this.a[i]]; }
  _up(i) {
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!this._gt(i, p)) break;
      this._swap(i, p); i = p;
    }
  }
  _down(i) {
    const n = this.a.length;
    for (;;) {
      const l = 2 * i + 1, r = l + 1;
      let m = i;
      if (l < n && this._gt(l, m)) m = l;
      if (r < n && this._gt(r, m)) m = r;
      if (m === i) return;
      this._swap(i, m); i = m;
    }
  }
}

module.exports = { MaxHeap, keyFor, BASE_PRIORITY, AGING_RATE };
