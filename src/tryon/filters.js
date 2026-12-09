/**
 * One Euro filter (Casiez et al. 2012): smooths jitter when still, but
 * follows quickly when moving. Ideal for landmark tracking.
 */
export class OneEuro {
  constructor(minCutoff = 1.0, beta = 0.0, dCutoff = 1.0) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
    this.reset();
  }
  reset() {
    this.x = null;
    this.dx = 0;
    this.t = null;
  }
  static alpha(dt, cutoff) {
    const tau = 1 / (2 * Math.PI * cutoff);
    return 1 / (1 + tau / dt);
  }
  filter(value, t) {
    if (this.x === null) {
      this.x = value;
      this.t = t;
      return value;
    }
    const dt = Math.max(1e-3, t - this.t);
    this.t = t;
    const dx = (value - this.x) / dt;
    const ad = OneEuro.alpha(dt, this.dCutoff);
    this.dx = ad * dx + (1 - ad) * this.dx;
    const cutoff = this.minCutoff + this.beta * Math.abs(this.dx);
    const a = OneEuro.alpha(dt, cutoff);
    this.x = a * value + (1 - a) * this.x;
    return this.x;
  }
}

/** Filters an array of numbers (e.g. a vector) component-wise. */
export class OneEuroVec {
  constructor(size, minCutoff, beta, dCutoff) {
    this.f = Array.from({ length: size }, () => new OneEuro(minCutoff, beta, dCutoff));
  }
  filter(values, t) {
    return values.map((v, i) => this.f[i].filter(v, t));
  }
  reset() {
    this.f.forEach((f) => f.reset());
  }
}

/** Damped pendulum for dangling pieces (earring drops, pendants). */
export class Pendulum {
  constructor(length = 0.06, damping = 3.2) {
    this.length = length;
    this.damping = damping;
    this.theta = 0;
    this.omega = 0;
    this.ax = 0;
  }
  /** ax: horizontal acceleration of the pivot in m/s^2 (screen right = +). */
  setPivotAcceleration(ax) {
    const clamped = Math.max(-9, Math.min(9, ax));
    this.ax += (clamped - this.ax) * 0.5;
  }
  step(dt) {
    const g = 9.81;
    const L = this.length;
    const n = 3;
    const h = Math.min(dt, 0.05) / n;
    for (let i = 0; i < n; i++) {
      const alpha = -(g / L) * Math.sin(this.theta) - this.damping * this.omega - (this.ax / L) * Math.cos(this.theta);
      this.omega += alpha * h;
      this.theta += this.omega * h;
    }
    this.theta = Math.max(-0.7, Math.min(0.7, this.theta));
    this.ax *= Math.exp(-dt * 10);
    return this.theta;
  }
  reset() {
    this.theta = 0;
    this.omega = 0;
    this.ax = 0;
  }
}

/** Tracks a 2D point and reports its acceleration in px/s^2. */
export class AccelTracker {
  constructor() {
    this.reset();
  }
  reset() {
    this.p = null;
    this.v = null;
    this.t = null;
  }
  push(x, y, t) {
    let a = [0, 0];
    if (this.p && t > this.t) {
      const dt = t - this.t;
      const v = [(x - this.p[0]) / dt, (y - this.p[1]) / dt];
      if (this.v) a = [(v[0] - this.v[0]) / dt, (v[1] - this.v[1]) / dt];
      this.v = v;
    }
    this.p = [x, y];
    this.t = t;
    return a;
  }
}
