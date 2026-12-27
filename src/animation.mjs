import {validateImageSource} from './validation.mjs';

/**
 * Board JSON schema 2 animation (01-1A3), isolated from the shared
 * validation/renderer entry points until the 01-1C joint integration.
 *
 * This module only validates declarative keyframes, evaluates the state at
 * an explicit elapsed time, and applies the resulting transform to a Canvas
 * 2D context. It never runs code from board data, loads external URLs, or
 * manages playback timers/UI; the host application owns those.
 */

export const MAX_ANIMATION_IMAGE_TOTAL_LENGTH = 2_000_000;
export const MAX_ANIMATION_IMAGE_KEYFRAMES = 16;

const FIELDS = Object.freeze({
  translateX: {min: -1800, max: 1800, initial: 0},
  translateY: {min: -1800, max: 1800, initial: 0},
  scaleX: {min: 0, max: 10, initial: 1},
  scaleY: {min: 0, max: 10, initial: 1},
  rotation: {min: -3600, max: 3600, initial: 0},
  opacity: {min: 0, max: 1, initial: 1},
});
const FIELD_NAMES = Object.freeze(Object.keys(FIELDS));
const ANIMATION_KEYS = new Set(['durationMs', 'iterations', 'keyframes']);
const KEYFRAME_KEYS = new Set(['t', 'src', ...FIELD_NAMES]);

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function rejectUnknownKeys(object, allowed, label) {
  for (const key of Object.keys(object)) {
    if (!allowed.has(key)) throw new TypeError(`Invalid animation ${label} field: ${key}`);
  }
}

/**
 * Validate one element's `animation` value and return a canonical copy.
 *
 * `object` is the owning element (only `type` and, for images, `src` are
 * read). Omitted keyframe fields are resolved here: the first frame falls
 * back to the specification defaults and later frames inherit the previous
 * frame, so evaluation never has to re-apply inheritance. For image
 * elements every canonical frame carries the effective `src`; for other
 * element types a keyframe `src` is rejected.
 */
export function normalizeAnimation(animation, object = {}) {
  if (!isPlainObject(animation)) throw new TypeError('Invalid animation');
  rejectUnknownKeys(animation, ANIMATION_KEYS, 'animation');
  const {durationMs, iterations = 1, keyframes} = animation;
  if (!Number.isInteger(durationMs) || durationMs < 1 || durationMs > 60_000) {
    throw new RangeError('Invalid animation durationMs');
  }
  if (iterations !== 'infinite' &&
      (!Number.isInteger(iterations) || iterations < 1 || iterations > 1000)) {
    throw new RangeError('Invalid animation iterations');
  }
  if (!Array.isArray(keyframes) || keyframes.length < 2 || keyframes.length > 64) {
    throw new RangeError('Invalid animation keyframes');
  }

  const isImage = object.type === 'image';
  let current = {};
  for (const name of FIELD_NAMES) current[name] = FIELDS[name].initial;
  if (isImage) current.src = validateImageSource(object.src);

  let imageKeyframes = 0;
  let previousT = -1;
  const normalized = keyframes.map((keyframe, index) => {
    if (!isPlainObject(keyframe)) throw new TypeError('Invalid animation keyframe');
    rejectUnknownKeys(keyframe, KEYFRAME_KEYS, 'keyframe');
    const {t} = keyframe;
    if (!Number.isInteger(t) || t <= previousT || t > durationMs) {
      throw new RangeError('Invalid animation keyframe t');
    }
    if (index === 0 && t !== 0) throw new RangeError('Invalid animation keyframe t');
    previousT = t;

    const frame = {t};
    for (const name of FIELD_NAMES) {
      const value = keyframe[name];
      if (value !== undefined) {
        const {min, max} = FIELDS[name];
        if (!Number.isFinite(value) || value < min || value > max) {
          throw new RangeError(`Invalid animation keyframe ${name}`);
        }
        current[name] = value;
      }
      frame[name] = current[name];
    }
    if (keyframe.src !== undefined) {
      if (!isImage) throw new TypeError('Animation keyframe src is only valid for image objects');
      const nextSrc = validateImageSource(keyframe.src);
      // Canonical frames repeat the effective src on every keyframe, so
      // only an actual switch counts; otherwise re-normalizing a
      // normalized animation would spuriously exceed the limit.
      if (nextSrc !== current.src) {
        imageKeyframes += 1;
        if (imageKeyframes > MAX_ANIMATION_IMAGE_KEYFRAMES) {
          throw new RangeError('Too many animation image keyframes');
        }
        current.src = nextSrc;
      }
    }
    if (isImage) frame.src = current.src;
    return frame;
  });
  if (previousT !== durationMs) throw new RangeError('Invalid animation keyframe t');

  return {durationMs, iterations, keyframes: normalized};
}

/**
 * Evaluate a normalized animation at `elapsedMs` after display start.
 *
 * Numeric fields are linearly interpolated between adjacent keyframes.
 * Image `src` is not interpolated: it switches exactly at its keyframe
 * time. Finite iterations hold the last keyframe after the final cycle;
 * `infinite` (and any later cycle) wraps to the cycle-local time, so an
 * exact cycle boundary evaluates as t=0 of the next cycle.
 */
export function evaluateAnimation(animation, elapsedMs) {
  if (!Number.isFinite(elapsedMs) || elapsedMs < 0) {
    throw new RangeError('Invalid animation elapsed time');
  }
  const {durationMs, iterations, keyframes} = animation;
  const finished = iterations !== 'infinite' && elapsedMs >= durationMs * iterations;
  const local = finished ? durationMs : elapsedMs % durationMs;
  if (local === durationMs) {
    const last = keyframes[keyframes.length - 1];
    const state = {};
    for (const name of FIELD_NAMES) state[name] = last[name];
    if (last.src !== undefined) state.src = last.src;
    return state;
  }

  let index = 0;
  while (index < keyframes.length - 2 && keyframes[index + 1].t <= local) index += 1;
  const from = keyframes[index];
  const to = keyframes[index + 1];
  const ratio = (local - from.t) / (to.t - from.t);

  const state = {};
  for (const name of FIELD_NAMES) {
    state[name] = ratio === 0 ? from[name] : from[name] + (to[name] - from[name]) * ratio;
  }
  // At an exact keyframe time the segment starting there is selected above,
  // so `from.src` is already the switched image; between keyframes the
  // earlier frame's image stays until the next keyframe time.
  if (from.src !== undefined) state.src = from.src;
  return state;
}

/** Time-zero/static state: t=0 frame if animated, else identity. */
export function staticAnimationState(object = {}) {
  // Still output is the animation's t=0 appearance, not identity, when the
  // first keyframe offsets/scales/rotates/fades or switches the image.
  if (object.animation) {
    return evaluateAnimation(normalizeAnimation(object.animation, object), 0);
  }
  const state = {};
  for (const name of FIELD_NAMES) state[name] = FIELDS[name].initial;
  if (object.type === 'image') state.src = object.src;
  return state;
}

/**
 * The unique embedded image sources an element needs pre-decoded before
 * playback, including every image-switching keyframe. Elements without
 * animation contribute only their own image source. (The board-wide
 * capacity rule counts image switches instead; see
 * `assertAnimationImageBudget`.)
 */
export function animationImageSources(object) {
  if (object.type !== 'image') return [];
  const sources = new Set([object.src]);
  if (object.animation) {
    for (const keyframe of object.animation.keyframes) {
      if (keyframe.src !== undefined) sources.add(keyframe.src);
    }
  }
  return [...sources];
}

/**
 * Enforce the board-wide image capacity from the specification: element
 * sources plus each keyframe image switch total at most 2,000,000
 * characters. Raw and normalized objects give the same result because a
 * repeated effective `src` is not a switch.
 */
export function assertAnimationImageBudget(objects) {
  let total = 0;
  for (const object of objects) {
    if (object.type !== 'image') continue;
    let currentSrc = validateImageSource(object.src);
    total += currentSrc.length;
    const keyframes = object.animation?.keyframes ?? [];
    let imageKeyframes = 0;
    for (const keyframe of keyframes) {
      if (keyframe.src === undefined) continue;
      const nextSrc = validateImageSource(keyframe.src);
      // Repeated effective src (canonical form) is not a new switch and
      // must not be charged again, keeping the budget idempotent.
      if (nextSrc === currentSrc) continue;
      imageKeyframes += 1;
      if (imageKeyframes > MAX_ANIMATION_IMAGE_KEYFRAMES) {
        throw new RangeError('Too many animation image keyframes');
      }
      total += nextSrc.length;
      currentSrc = nextSrc;
    }
    if (total > MAX_ANIMATION_IMAGE_TOTAL_LENGTH) {
      throw new RangeError('Animation image sources exceed board capacity');
    }
  }
  return total;
}

/**
 * Apply an evaluated state around the element center `(x+w/2, y+h/2)`.
 * Per the specification the point transform is scale, then rotation
 * (clockwise, degrees), then translation; opacity multiplies the current
 * alpha. The caller wraps drawing in save/restore.
 */
export function applyAnimationTransform(ctx, object, state) {
  const centerX = object.x + object.w / 2;
  const centerY = object.y + object.h / 2;
  ctx.translate(centerX + state.translateX, centerY + state.translateY);
  ctx.rotate(state.rotation * Math.PI / 180);
  ctx.scale(state.scaleX, state.scaleY);
  ctx.translate(-centerX, -centerY);
  ctx.globalAlpha *= state.opacity;
}
