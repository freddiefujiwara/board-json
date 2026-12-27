# Board JSON animation module (01-1A3)

`src/animation.mjs` implements the schema 2 animation rules from the
[specification](../README.md) as an isolated module, so it can land in
parallel with the ellipse/polygon module (01-1A2) without either side
editing the shared `src/validation.mjs`, `src/renderer.mjs`, or
`src/index.mjs`. Until the 01-1C joint integration registers it,
`validateBoard` accepts `schema: 2` shapes (01-1C shapes side) but
rejects any element `animation`, and nothing here is reachable from the
public entry point.

## API

- `normalizeAnimation(animation, object)` validates one element's
  `animation` and returns a canonical copy. Duration (1–60000 ms),
  iterations (1–1000 or `"infinite"`, default 1), 2–64 keyframes with
  integer `t` starting at 0, strictly increasing, ending at `durationMs`,
  and every field range from the specification are enforced. Unknown
  fields are rejected. Omitted keyframe fields are resolved during
  normalization: the first frame uses the specification defaults
  (translate 0, scale 1, rotation 0, opacity 1) and later frames inherit
  the previous frame. For image elements a canonical frame carries
  `src` only when it switches the effective image (validated with the
  shared embedded-image validator); a keyframe `src` on any other
  element type is rejected. At most 16 keyframes per image element may
  specify `src`, and every authored occurrence counts toward that limit,
  including repeats of the current image. Keeping only switches in the
  canonical form is what makes re-normalizing it idempotent: the
  canonical form counts each switch once instead of being charged again
  for authored repeats it no longer contains.
- `evaluateAnimation(animation, elapsedMs)` evaluates a normalized
  animation at an explicit elapsed time. Numeric fields interpolate
  linearly; image `src` switches exactly at its keyframe time and is
  never interpolated; `state.src` is present only once a switch has
  happened, otherwise the host uses the element's own `src`. An exact
  cycle boundary starts the next cycle at
  t=0; after the final finite cycle the last keyframe (image included)
  is held. `elapsedMs` must be finite and non-negative; fractional
  playback positions are accepted. The library manages no timers or UI.
- `staticAnimationState(object)` is the t=0 appearance (the first
  keyframe when animated, identity otherwise), used for still output
  such as Whiteboard's PPT export. For an animated image whose first
  frame does not switch the image, the element's own `src` is supplied.
- `animationImageSources(object)` lists the unique embedded sources that
  must be pre-decoded before playback, including image-switching
  keyframes, so a frame switch never waits on a decode.
- `assertAnimationImageBudget(objects)` enforces the board-wide capacity
  on authored (raw, pre-normalization) objects: element sources plus
  each authored keyframe `src` occurrence, repeats included, total at
  most 2,000,000 characters, with the per-element 16-occurrence limit.
  Oversized input is rejected, never truncated. A canonical animation
  retains only actual switches and has already passed this check in its
  authored form, so the budget is not re-applied to it.
- `applyAnimationTransform(ctx, object, state)` applies an evaluated
  state around the element center `(x+w/2, y+h/2)`: scale, then clockwise
  rotation in degrees, then translation, with opacity multiplying the
  current alpha. The caller wraps drawing in `save`/`restore`.

## 01-1C integration checklist

1. Rebase onto whichever of 01-1A2 / 01-1A3 merged first; only then edit
   the shared entry points, once.
2. `validateBoard`: accept `schema: 2`, normalize each element's optional
   `animation` with `normalizeAnimation`, run
   `assertAnimationImageBudget` on the raw objects, and keep rejecting
   unsupported shapes/animations instead of dropping them.
3. `prepareBoard`: pre-decode `animationImageSources(object)` for every
   image element into the existing source-keyed image map.
4. `renderBoard`: accept an explicit elapsed time (default 0, the static
   appearance), evaluate each element, wrap `drawObject` in
   `save`/`applyAnimationTransform`/`restore`, and draw image elements
   with the evaluated `state.src`.
5. Export the animation API from `src/index.mjs`, add
   `test/animation.test.mjs` (and the shapes tests) to the CI unit-test
   command so the 100% coverage gate covers the new modules, and add a
   browser pixel check for rotation and image switching.

## Verification

```sh
node --test --experimental-test-coverage --test-coverage-include='src/animation.mjs' --test-coverage-lines=100 --test-coverage-functions=100 --test-coverage-branches=100 test/animation.test.mjs
```
