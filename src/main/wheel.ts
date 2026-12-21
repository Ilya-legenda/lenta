// Mouse wheel and touchpad scrolling → strip actions, niri-style. Pure (no Electron), unit-tested.
import { matchBinding, type Action, type Binding, type ModKey, type WheelCode } from './keybindings.ts';

/**
 * A wheel event, from the page's `wheel` DOM event (see preload/wheel.ts): DOM signs, positive =
 * down / right. Chromium's DOM can't tell a touchpad from a mouse wheel, so neither does this.
 */
export interface WheelInput {
  /** Pixels. */
  readonly deltaX: number;
  readonly deltaY: number;
  /** Wheel notches (Chromium's `wheelDelta` / 120): a mouse notch is 1, a touchpad ~40 px is 1. */
  readonly ticksX: number;
  readonly ticksY: number;
  readonly alt: boolean;
  readonly control: boolean;
  readonly meta: boolean;
  readonly shift: boolean;
  /** Milliseconds, monotonic. */
  readonly time: number;
}

export type WheelResult =
  /** Not ours: the page scrolls as usual. */
  | { readonly kind: 'pass' }
  /** Ours, but nothing to do right now (between steps, or after a swipe's one step): the page must not scroll. */
  | { readonly kind: 'swallow' }
  | { readonly kind: 'action'; readonly action: Action }
  /** Scroll the strip by `delta` px (positive = view moves right), following the fingers. */
  | { readonly kind: 'pan'; readonly delta: number };

/** Events closer together than this belong to one gesture (a swipe and its momentum, or a spin of the wheel). */
export const GESTURE_GAP_MS = 150;
/** A swipe this small (in notches) is a touch, not a step. */
const MIN_TICKS = 0.1;

interface Gesture {
  lastTime: number;
  readonly axis: 'x' | 'y';
  /** What the gesture was given at its start; it keeps that for its whole length. */
  readonly kind: 'pass' | 'pan' | 'bind';
  /** Notches not yet turned into steps, along `axis`. */
  ticks: number;
  /** A binding with a cooldown already fired during this gesture. */
  fired: boolean;
}

/**
 * Turns wheel events into strip actions. A gesture (events less than GESTURE_GAP_MS apart,
 * momentum included) is classified by its first event and treated the same until it ends:
 * - sideways with exactly Mod held → `pan` (the strip follows; it settles on a column after);
 * - a wheel binding for the direction and modifiers held → its action. A binding with a
 *   cooldown (workspaces) fires once per gesture and then waits out its cooldown, so one swipe
 *   or one burst of notches is one step; others fire on every notch;
 * - anything else → `pass`, so pages scroll normally (with no modifier there's never a binding).
 */
export class WheelGestures {
  #gesture: Gesture | undefined;
  /** When each binding last fired (cooldowns). */
  readonly #lastFired = new Map<Binding, number>();

  handle(input: WheelInput, binds: readonly Binding[], mod: ModKey, platform: string): WheelResult {
    const previous = this.#gesture;
    const gesture = previous && input.time - previous.lastTime < GESTURE_GAP_MS ? previous : this.#start(input, binds, mod, platform);
    gesture.lastTime = input.time;
    this.#gesture = gesture;
    if (gesture.kind === 'pass') return { kind: 'pass' };
    if (gesture.kind === 'pan') return { kind: 'pan', delta: input.deltaX };

    const binding = bindingFor(input, gesture.axis, binds, mod, platform);
    if (!binding) return { kind: 'swallow' }; // modifiers changed mid-gesture: still not the page's
    gesture.ticks += Math.abs(gesture.axis === 'x' ? input.ticksX : input.ticksY);
    if (binding.cooldownMs) {
      const last = this.#lastFired.get(binding);
      if (gesture.fired || gesture.ticks < MIN_TICKS || (last !== undefined && input.time - last < binding.cooldownMs)) return { kind: 'swallow' };
      gesture.fired = true;
    } else {
      if (gesture.ticks < 1 - 1e-6) return { kind: 'swallow' };
      gesture.ticks -= 1;
    }
    this.#lastFired.set(binding, input.time);
    return { kind: 'action', action: binding.action };
  }

  #start(input: WheelInput, binds: readonly Binding[], mod: ModKey, platform: string): Gesture {
    const axis = Math.abs(input.deltaX) > Math.abs(input.deltaY) ? 'x' : 'y';
    const exactlyMod = input.alt === (mod === 'alt') && input.control === (mod === 'ctrl') && input.meta === (mod === 'meta') && !input.shift;
    let kind: Gesture['kind'] = 'pass';
    if (axis === 'x' && exactlyMod) kind = 'pan';
    else if (bindingFor(input, axis, binds, mod, platform)) kind = 'bind';
    return { lastTime: input.time, axis, kind, ticks: 0, fired: false };
  }
}

/** The wheel binding for this scroll, if any. */
function bindingFor(input: WheelInput, axis: 'x' | 'y', binds: readonly Binding[], mod: ModKey, platform: string): Binding | undefined {
  const delta = axis === 'x' ? input.deltaX : input.deltaY;
  if (delta === 0) return undefined;
  const code: WheelCode = axis === 'x' ? (delta > 0 ? 'WheelScrollRight' : 'WheelScrollLeft') : delta > 0 ? 'WheelScrollDown' : 'WheelScrollUp';
  const keys = { alt: input.alt, control: input.control, meta: input.meta, shift: input.shift };
  const binding = matchBinding({ code, ...keys }, mod, platform, binds);
  // macOS turns Shift + a mouse wheel into sideways scrolling; Mod+Shift+WheelScrollDown means the wheel.
  if (!binding && axis === 'x' && input.shift) {
    return matchBinding({ code: delta > 0 ? 'WheelScrollDown' : 'WheelScrollUp', ...keys }, mod, platform, binds);
  }
  return binding;
}
