import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeAnimation, evaluateAnimation, staticAnimationState,
  animationImageSources, assertAnimationImageBudget, applyAnimationTransform,
} from '../src/animation.mjs';

const rect = {id: 'r', type: 'rect', x: 100, y: 50, w: 200, h: 100};
const srcA = 'data:image/png;base64,YQ==';
const srcB = 'data:image/png;base64,YWI=';
const srcC = 'data:image/webp;base64,YWJj';
const image = {id: 'i', type: 'image', x: 0, y: 0, w: 40, h: 40, src: srcA};
const blink = {
  durationMs: 3000, iterations: 'infinite',
  keyframes: [
    {t: 0, scaleY: 1}, {t: 2700, scaleY: 1}, {t: 2800, scaleY: 0.1},
    {t: 2900, scaleY: 1}, {t: 3000, scaleY: 1},
  ],
};

test('normalize resolves defaults and inheritance into canonical keyframes', () => {
  const normalized = normalizeAnimation({
    durationMs: 1000,
    keyframes: [{t: 0, translateX: 10, rotation: 45}, {t: 500, opacity: 0.5}, {t: 1000, translateX: -10}],
  }, rect);
  assert.equal(normalized.iterations, 1);
  assert.deepEqual(normalized.keyframes[0], {
    t: 0, translateX: 10, translateY: 0, scaleX: 1, scaleY: 1, rotation: 45, opacity: 1,
  });
  // Omitted fields inherit the previous frame, not the defaults.
  assert.deepEqual(normalized.keyframes[1], {
    t: 500, translateX: 10, translateY: 0, scaleX: 1, scaleY: 1, rotation: 45, opacity: 0.5,
  });
  assert.equal(normalized.keyframes[2].translateX, -10);
  assert.equal(normalized.keyframes[2].opacity, 0.5);
  assert.equal(normalizeAnimation(blink, rect).iterations, 'infinite');
  assert.equal(normalizeAnimation({durationMs: 1, iterations: 1000, keyframes: [{t: 0}, {t: 1}]}, rect).iterations, 1000);
  // Boundary values for every numeric field are accepted.
  const bounds = normalizeAnimation({
    durationMs: 60000,
    keyframes: [
      {t: 0, translateX: -1800, translateY: 1800, scaleX: 0, scaleY: 10, rotation: -3600, opacity: 0},
      {t: 60000, translateX: 1800, translateY: -1800, scaleX: 10, scaleY: 0, rotation: 3600, opacity: 1},
    ],
  }, rect);
  assert.equal(bounds.keyframes[1].rotation, 3600);
});

test('normalize rejects malformed animation, duration, iterations and keyframe lists', () => {
  for (const bad of [null, [], 'x', 42]) assert.throws(() => normalizeAnimation(bad, rect), /Invalid animation$/);
  assert.throws(() => normalizeAnimation({...blink, autoplay: true}, rect), /Invalid animation animation field/);
  for (const durationMs of [0, 60001, 1.5, '1000', NaN, undefined]) {
    assert.throws(() => normalizeAnimation({durationMs, keyframes: [{t: 0}, {t: 1}]}, rect), /durationMs/);
  }
  for (const iterations of [0, 1001, 1.5, 'forever', null]) {
    assert.throws(() => normalizeAnimation({durationMs: 10, iterations, keyframes: [{t: 0}, {t: 10}]}, rect), /iterations/);
  }
  for (const keyframes of [undefined, {}, [{t: 0}], Array.from({length: 65}, (_, i) => ({t: i}))]) {
    assert.throws(() => normalizeAnimation({durationMs: 64, keyframes}, rect), /keyframes/);
  }
});

test('normalize rejects malformed keyframes, times and field values', () => {
  const make = keyframes => () => normalizeAnimation({durationMs: 100, keyframes}, rect);
  for (const bad of [null, [], 'x']) assert.throws(make([bad, {t: 100}]), /Invalid animation keyframe$/);
  assert.throws(make([{t: 0, fill: '#fff'}, {t: 100}]), /Invalid animation keyframe field/);
  // t must be an integer, start at 0, strictly increase and end at durationMs.
  for (const keyframes of [
    [{t: 1}, {t: 100}], [{t: 0}, {t: 99}], [{t: 0}, {t: 0}, {t: 100}],
    [{t: 0}, {t: 50}, {t: 40}, {t: 100}], [{t: 0}, {t: 101}],
    [{t: 0}, {t: 50.5}, {t: 100}], [{t: 0}, {}, {t: 100}], [{}, {t: 100}],
  ]) assert.throws(make(keyframes), /keyframe t/);
  for (const [field, value] of [
    ['translateX', -1801], ['translateY', 1801], ['scaleX', -0.1], ['scaleY', 10.1],
    ['rotation', 3601], ['rotation', -3601], ['opacity', -0.1], ['opacity', 1.1],
    ['translateX', NaN], ['scaleX', Infinity], ['opacity', '0.5'],
  ]) assert.throws(make([{t: 0, [field]: value}, {t: 100}]), new RegExp(field));
});

test('image keyframe src switches, inherits and is validated', () => {
  const normalized = normalizeAnimation({
    durationMs: 100,
    keyframes: [{t: 0}, {t: 40, src: srcB}, {t: 80}, {t: 100, src: srcC}],
  }, image);
  // Canonical frames carry src only on an actual switch.
  assert.deepEqual(normalized.keyframes.map(f => f.src), [undefined, srcB, undefined, srcC]);
  // src is image-only, and both the element and keyframe sources must be
  // embedded data URLs accepted by the shared v1 validator.
  assert.throws(() => normalizeAnimation({durationMs: 10, keyframes: [{t: 0, src: srcB}, {t: 10}]}, rect), /only valid for image/);
  assert.throws(() => normalizeAnimation({durationMs: 10, keyframes: [{t: 0}, {t: 10}]}, {...image, src: 'https://example.com/x.png'}), /Invalid embedded image/);
  assert.throws(() => normalizeAnimation({durationMs: 10, keyframes: [{t: 0, src: 'data:image/svg+xml;base64,aaaa'}, {t: 10}]}, image), /Invalid embedded image/);
  const many = Array.from({length: 18}, (_, i) => ({t: i * 10, ...(i > 0 ? {src: i % 2 ? srcB : srcC} : {})}));
  assert.throws(() => normalizeAnimation({durationMs: 170, keyframes: many}, image), /Too many animation image keyframes/);
  // Every authored occurrence counts, even repeating the same src:
  // 16 repeats pass, the 17th is rejected.
  const max = Array.from({length: 17}, (_, i) => ({t: i * 10, ...(i > 0 ? {src: srcB} : {})}));
  assert.equal(normalizeAnimation({durationMs: 160, keyframes: max}, image).keyframes.length, 17);
  const repeat17 = Array.from({length: 18}, (_, i) => ({t: i * 10, ...(i > 0 ? {src: srcB} : {})}));
  assert.throws(() => normalizeAnimation({durationMs: 170, keyframes: repeat17}, image), /Too many animation image keyframes/);
  const sameAsBase17 = Array.from({length: 18}, (_, i) => ({t: i * 10, ...(i > 0 ? {src: srcA} : {})}));
  assert.throws(() => normalizeAnimation({durationMs: 170, keyframes: sameAsBase17}, image), /Too many animation image keyframes/);
});

test('evaluate interpolates linearly and matches the specification blink example', () => {
  const animation = normalizeAnimation(blink, rect);
  assert.equal(evaluateAnimation(animation, 0).scaleY, 1);
  assert.equal(evaluateAnimation(animation, 2750).scaleY, 0.55);
  assert.equal(evaluateAnimation(animation, 2800).scaleY, 0.1);
  assert.equal(evaluateAnimation(animation, 2850).scaleY, 0.55);
  const move = normalizeAnimation({
    durationMs: 1000, iterations: 2,
    keyframes: [{t: 0, translateX: 0, rotation: 0, opacity: 1}, {t: 1000, translateX: 100, rotation: 90, opacity: 0}],
  }, rect);
  assert.deepEqual(evaluateAnimation(move, 250), {
    translateX: 25, translateY: 0, scaleX: 1, scaleY: 1, rotation: 22.5, opacity: 0.75,
  });
  // Fractional elapsed times are valid playback positions.
  assert.equal(evaluateAnimation(move, 2.5).translateX, 0.25);
});

test('evaluate wraps cycles, holds the final frame and switches images instantly', () => {
  const animation = normalizeAnimation({
    durationMs: 100, iterations: 2,
    keyframes: [{t: 0, translateX: 0}, {t: 100, translateX: 10, src: srcB}],
  }, image);
  // No switch yet: state.src is absent and the host uses the element src.
  assert.equal(evaluateAnimation(animation, 99).src, undefined);
  // Exact cycle boundary starts the next cycle at t=0...
  assert.equal(evaluateAnimation(animation, 100).translateX, 0);
  assert.equal(evaluateAnimation(animation, 100).src, undefined);
  assert.equal(evaluateAnimation(animation, 150).translateX, 5);
  // ...while the end of the final cycle holds the last keyframe, image included.
  assert.equal(evaluateAnimation(animation, 200).translateX, 10);
  assert.equal(evaluateAnimation(animation, 200).src, srcB);
  assert.equal(evaluateAnimation(animation, 99999).src, srcB);

  const infinite = normalizeAnimation({...blink}, rect);
  assert.equal(evaluateAnimation(infinite, 3000).scaleY, 1);
  assert.equal(evaluateAnimation(infinite, 5800).scaleY, 0.1);

  const switching = normalizeAnimation({
    durationMs: 100,
    keyframes: [{t: 0}, {t: 40, src: srcB}, {t: 100, src: srcC}],
  }, image);
  assert.equal(evaluateAnimation(switching, 39).src, undefined);
  assert.equal(evaluateAnimation(switching, 40).src, srcB);
  assert.equal(evaluateAnimation(switching, 99).src, srcB);
  assert.equal(evaluateAnimation(switching, 100).src, srcC);

  for (const elapsed of [-1, NaN, Infinity, '10']) {
    assert.throws(() => evaluateAnimation(animation, elapsed), /elapsed time/);
  }
});

test('static state and pre-decode source collection', () => {
  assert.deepEqual(staticAnimationState(rect), {
    translateX: 0, translateY: 0, scaleX: 1, scaleY: 1, rotation: 0, opacity: 1,
  });
  assert.equal(staticAnimationState(image).src, srcA);
  assert.deepEqual(animationImageSources(rect), []);
  assert.deepEqual(animationImageSources(image), [srcA]);
  const animated = {
    ...image,
    animation: normalizeAnimation({
      durationMs: 100,
      keyframes: [{t: 0}, {t: 40, src: srcB}, {t: 80, src: srcA}, {t: 100, src: srcC}],
    }, image),
  };
  assert.deepEqual(animationImageSources(animated), [srcA, srcB, srcC]);
  // Raw (pre-normalization) frames without src contribute nothing extra.
  assert.deepEqual(animationImageSources({...image, animation: {keyframes: [{t: 0}, {t: 1, src: srcB}]}}), [srcA, srcB]);
});

test('board-wide image budget counts authored occurrences and enforces limits', () => {
  assert.equal(assertAnimationImageBudget([rect, image]), srcA.length);
  const animated = {
    ...image,
    animation: {durationMs: 100, keyframes: [{t: 0}, {t: 50, src: srcB}, {t: 100, src: srcB}]},
  };
  // Each authored occurrence is charged, repeats included.
  assert.equal(assertAnimationImageBudget([animated]), srcA.length + 2 * srcB.length);
  const repeat17 = {...image, animation: {keyframes: Array.from({length: 17}, () => ({src: srcB}))}};
  assert.throws(() => assertAnimationImageBudget([repeat17]), /Too many animation image keyframes/);
  assert.throws(() => assertAnimationImageBudget([{...image, src: 'nope'}]), /Invalid embedded image/);
  assert.throws(() => assertAnimationImageBudget([{
    ...image, animation: {keyframes: [{t: 0, src: 'nope'}]},
  }]), /Invalid embedded image/);
  const many = {
    ...image,
    animation: {keyframes: Array.from({length: 17}, (_, i) => ({src: i % 2 ? srcB : srcC}))},
  };
  assert.throws(() => assertAnimationImageBudget([many]), /Too many animation image keyframes/);
  const prefix = 'data:image/png;base64,';
  // Keep each source within the 120,000-character embedded-image limit.
  // Distinct sources make every keyframe an image switch, so the base
  // source plus 16 switches exceed the 2,000,000-character board budget.
  const largeA = prefix + 'a'.repeat(119976);
  const largeB = prefix + 'b'.repeat(119976);
  assert.ok(largeA.length <= 120000 && largeB.length <= 120000);
  const over = {
    ...image, src: largeA,
    animation: {keyframes: Array.from({length: 16}, (_, i) => ({src: i % 2 ? largeA : largeB}))},
  };
  assert.throws(() => assertAnimationImageBudget([over]), /exceed board capacity/);
});

test('applyAnimationTransform scales, rotates, translates around the center and multiplies alpha', () => {
  const calls = [];
  const ctx = {
    globalAlpha: 0.8,
    translate: (x, y) => calls.push(['translate', x, y]),
    rotate: angle => calls.push(['rotate', angle]),
    scale: (x, y) => calls.push(['scale', x, y]),
  };
  applyAnimationTransform(ctx, rect, {
    translateX: 10, translateY: -5, scaleX: 2, scaleY: 0.5, rotation: 90, opacity: 0.5,
  });
  // Center is (200, 100); canvas composition applies scale first, then
  // rotation, then translation to the drawn point.
  assert.deepEqual(calls, [
    ['translate', 210, 95],
    ['rotate', Math.PI / 2],
    ['scale', 2, 0.5],
    ['translate', -200, -100],
  ]);
  assert.equal(ctx.globalAlpha, 0.4);
});

test('re-normalizing a normalized animation is idempotent and static is t=0', () => {
  const keyframes = Array.from({length: 64}, (_, i) => ({
    t: i * 10, translateX: i, ...(i === 32 ? {src: srcB} : {}),
  }));
  const once = normalizeAnimation({durationMs: 630, keyframes}, image);
  assert.deepEqual(normalizeAnimation(once, image), once);
  assert.equal(assertAnimationImageBudget([{...image, animation: once}]),
    assertAnimationImageBudget([{...image, animation: {durationMs: 630, keyframes}}]));
  const animated = {...image, animation: {
    durationMs: 100,
    keyframes: [{t: 0, translateX: 30, opacity: 0.5, src: srcB}, {t: 100, translateX: 0}],
  }};
  assert.deepEqual(staticAnimationState(animated),
    evaluateAnimation(normalizeAnimation(animated.animation, image), 0));
  assert.equal(staticAnimationState(animated).src, srcB);
  assert.equal(staticAnimationState(animated).translateX, 30);
  // t=0 without an image switch falls back to the element src, and an
  // animated non-image has no src at all.
  const noSwitch = {...image, animation: {durationMs: 100, keyframes: [{t: 0, translateX: 5}, {t: 100}]}};
  assert.equal(staticAnimationState(noSwitch).src, srcA);
  assert.equal(staticAnimationState(noSwitch).translateX, 5);
  assert.equal(staticAnimationState({...rect, animation: noSwitch.animation}).src, undefined);
  // Authored repeats are charged in the budget, but the canonical form
  // keeps only the switch, so re-normalizing it stays idempotent.
  const repeats = {durationMs: 160, keyframes: Array.from({length: 17}, (_, i) => ({t: i * 10, ...(i > 0 ? {src: srcB} : {})}))};
  const canonical = normalizeAnimation(repeats, image);
  assert.deepEqual(normalizeAnimation(canonical, image), canonical);
  assert.equal(canonical.keyframes.filter(f => f.src !== undefined).length, 1);
  assert.equal(assertAnimationImageBudget([{...image, animation: repeats}]), srcA.length + 16 * srcB.length);
  // Final-frame hold keeps the last switch even when the last canonical
  // frame itself carries no src.
  const hold = normalizeAnimation({durationMs: 100, keyframes: [{t: 0}, {t: 40, src: srcB}, {t: 100}]}, image);
  assert.equal(evaluateAnimation(hold, 100).src, srcB);
});
