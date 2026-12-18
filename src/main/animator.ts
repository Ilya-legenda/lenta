// Scalar tween driven by an injected clock/scheduler. No Electron imports (unit-tested).

export interface Scheduler {
  now(): number;
  schedule(callback: () => void, delayMs: number): unknown;
  cancel(handle: unknown): void;
}

export const realScheduler: Scheduler = {
  now: () => performance.now(),
  schedule: (callback, delayMs) => setTimeout(callback, delayMs),
  cancel: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export function easeOutCubic(t: number): number {
  return 1 - (1 - t) ** 3;
}

export interface AnimatorOptions {
  readonly initial: number;
  readonly durationMs: number;
  /** Frame interval, re-read per animation so it follows the window's current display. */
  readonly frameIntervalMs: () => number;
  readonly onFrame: (value: number) => void;
  readonly scheduler?: Scheduler;
}

/**
 * Animates a value toward a target with ease-out. Retargeting mid-flight restarts the curve
 * from the current value, so the motion never jumps.
 */
export class Animator {
  readonly #options: AnimatorOptions;
  readonly #scheduler: Scheduler;
  #durationMs: number;
  #value: number;
  #from: number;
  #to: number;
  #start = 0;
  #handle: unknown = undefined;

  constructor(options: AnimatorOptions) {
    this.#options = options;
    this.#scheduler = options.scheduler ?? realScheduler;
    this.#durationMs = options.durationMs;
    this.#value = this.#from = this.#to = options.initial;
  }

  get value(): number {
    return this.#value;
  }

  get target(): number {
    return this.#to;
  }

  get running(): boolean {
    return this.#handle !== undefined;
  }

  animateTo(target: number): void {
    if (target === this.#to) return;
    if (this.#durationMs <= 0 || target === this.#value) {
      this.jumpTo(target);
      return;
    }
    this.#from = this.#value;
    this.#to = target;
    this.#start = this.#scheduler.now();
    if (!this.running) this.#schedule();
  }

  /** Changes the duration for animations started from now on (config reload). */
  setDuration(durationMs: number): void {
    this.#durationMs = durationMs;
  }

  jumpTo(target: number): void {
    this.#stop();
    this.#value = this.#from = this.#to = target;
    this.#options.onFrame(target);
  }

  dispose(): void {
    this.#stop();
  }

  #tick = (): void => {
    this.#handle = undefined;
    const t = Math.min(1, (this.#scheduler.now() - this.#start) / this.#durationMs);
    this.#value = t >= 1 ? this.#to : this.#from + (this.#to - this.#from) * easeOutCubic(t);
    this.#options.onFrame(this.#value);
    if (t < 1) this.#schedule();
  };

  #schedule(): void {
    this.#handle = this.#scheduler.schedule(this.#tick, this.#options.frameIntervalMs());
  }

  #stop(): void {
    if (this.#handle !== undefined) this.#scheduler.cancel(this.#handle);
    this.#handle = undefined;
  }
}
