import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SHAPE_TYPES, MIN_POLYGON_POINTS, MAX_POLYGON_POINTS,
  normalizeShape, drawShape, isSimplePolygon, segmentsIntersect,
} from '../src/shapes.mjs';

const circle = {id: 'circle', type: 'ellipse', x: 80, y: 80, w: 120, h: 120, color: '#137C72'};
const diamond = [[0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]];
const decision = {id: 'decision', type: 'polygon', x: 260, y: 80, w: 180, h: 120, color: '#334D82', points: diamond};
const poly = points => ({...decision, points});

function recorder() {
  const calls = [];
  const ctx = new Proxy({}, {
    get: (_, name) => (...args) => calls.push([name, ...args]),
    set: (_, name, value) => (calls.push(['set', name, value]), true),
  });
  return {ctx, calls};
}

test('exports the supported shape types and point limits', () => {
  assert.deepEqual(SHAPE_TYPES, ['ellipse', 'polygon']);
  assert.ok(Object.isFrozen(SHAPE_TYPES));
  assert.equal(MIN_POLYGON_POINTS, 3);
  assert.equal(MAX_POLYGON_POINTS, 64);
});

test('normalizes the README v2 examples into canonical copies', () => {
  assert.deepEqual(normalizeShape(circle), {...circle, text: ''});
  const result = normalizeShape({...decision, extra: true});
  assert.deepEqual(result, {...decision, text: ''});
  assert.notEqual(result.points, diamond);
  assert.notEqual(result.points[0], diamond[0]);
  // Base defaults and ordering come from normalizeObjectBase.
  assert.deepEqual(Object.keys(normalizeShape({id: 'e', type: 'ellipse', x: 0, y: 0, w: 1, h: 1})),
    ['id', 'type', 'x', 'y', 'w', 'h', 'color', 'text']);
  // An ellipse ignores stray points.
  assert.equal('points' in normalizeShape({...circle, points: diamond}), false);
});

test('reuses v1 base limits and rejects v1 or unknown types', () => {
  assert.throws(() => normalizeShape({...circle, type: 'rect'}), TypeError);
  assert.throws(() => normalizeShape({...circle, type: 'star'}), TypeError);
  assert.throws(() => normalizeShape({...circle, id: 'bad id'}), TypeError);
  assert.throws(() => normalizeShape({...circle, w: 0}), RangeError);
  assert.throws(() => normalizeShape({...circle, x: 1801}), RangeError);
  assert.throws(() => normalizeShape({...circle, color: 'red'}), TypeError);
  assert.throws(() => normalizeShape(null), TypeError);
  assert.deepEqual(normalizeShape({...circle, x: 1800, y: 0, w: 1800}).x, 1800);
});

test('polygon accepts 3 to 64 points with coordinates in 0..1', () => {
  assert.equal(normalizeShape(poly([[0, 0], [1, 0], [0, 1]])).points.length, 3);
  const ring = Array.from({length: 64}, (_, i) => {
    const a = (i / 64) * Math.PI * 2;
    return [0.5 + 0.5 * Math.cos(a), 0.5 + 0.5 * Math.sin(a)];
  });
  assert.equal(normalizeShape(poly(ring)).points.length, 64);
  assert.throws(() => normalizeShape(poly([...ring, [0.5, 0.5]])), RangeError);
  assert.throws(() => normalizeShape(poly([[0, 0], [1, 0]])), RangeError);
  assert.throws(() => normalizeShape(poly(undefined)), RangeError);
  assert.throws(() => normalizeShape(poly('[[0,0],[1,0],[0,1]]')), RangeError);
});

test('polygon rejects malformed or out-of-range points', () => {
  for (const bad of [[0, 0, 0], [0], 'ab', null, [-0.01, 0], [0, 1.01], [NaN, 0], [Infinity, 0], ['0', 0]]) {
    assert.throws(() => normalizeShape(poly([bad, [1, 0], [0, 1]])), RangeError, JSON.stringify(bad));
  }
});

test('polygon accepts concave shapes and collinear intermediate vertices', () => {
  const arrow = [[0, 0], [1, 0.5], [0, 1], [0.3, 0.5]];
  assert.ok(isSimplePolygon(arrow));
  assert.ok(isSimplePolygon([[0, 0], [0.5, 0], [1, 0], [1, 1], [0, 1]]));
  assert.ok(isSimplePolygon(diamond));
  assert.ok(isSimplePolygon([[0, 0], [1, 0], [1, 1], [0, 1]].reverse()));
});

test('polygon rejects degenerate and self-intersecting shapes', () => {
  const cases = {
    collinear: [[0, 0], [0.5, 0.5], [1, 1]],
    zeroArea: [[0, 0], [1, 0], [0.5, 0], [0.2, 0]],
    duplicateConsecutive: [[0, 0], [0, 0], [1, 0], [0, 1]],
    duplicateNonConsecutive: [[0, 0], [1, 0], [0, 0], [0, 1]],
    bowtie: [[0, 0], [1, 1], [1, 0], [0, 1]],
    foldBack: [[0, 0], [1, 0], [0.5, 0], [0.5, 1]],
    touchesEdge: [[0, 0], [1, 0], [1, 1], [0.5, 0], [0, 1]],
    collinearOverlap: [[0, 0], [1, 0], [1, 1], [0.6, 0], [0.4, 0], [0, 1]],
  };
  for (const [name, points] of Object.entries(cases)) {
    assert.equal(isSimplePolygon(points), false, name);
    assert.throws(() => normalizeShape(poly(points)), RangeError, name);
  }
});

test('segmentsIntersect covers crossing, touching, collinear and disjoint cases', () => {
  assert.equal(segmentsIntersect([0, 0], [1, 1], [0, 1], [1, 0]), true);
  assert.equal(segmentsIntersect([0, 0], [1, 1], [1, 0], [0, 1]), true); // opposite orientation
  assert.equal(segmentsIntersect([1, 1], [0, 0], [0, 1], [1, 0]), true);
  assert.equal(segmentsIntersect([0, 0], [1, 0], [0.5, 0], [0.5, 1]), true); // T touch
  assert.equal(segmentsIntersect([0.5, 0], [0.5, 1], [0, 0], [1, 0]), true); // endpoint on other
  assert.equal(segmentsIntersect([0, 0], [0.5, 0], [0.5, 0], [1, 1]), true); // shared endpoint
  assert.equal(segmentsIntersect([0, 0], [1, 0], [0.2, 0], [0.4, 0]), true); // overlap, both inside
  assert.equal(segmentsIntersect([0.2, 0], [0.4, 0], [0, 0], [1, 0]), true);
  assert.equal(segmentsIntersect([0, 0], [1, 0], [2, 0], [3, 0]), false); // collinear disjoint
  assert.equal(segmentsIntersect([0, 0], [1, 0], [0, 1], [1, 1]), false); // parallel
  assert.equal(segmentsIntersect([0, 0], [1, 1], [2, 0], [1.6, 0.5]), false); // would meet if extended
  assert.equal(segmentsIntersect([0, 0], [0, 1], [1, 0], [0.5, 2]), false);
});

test('drawShape fills an ellipse inside its bounding box', () => {
  const {ctx, calls} = recorder();
  drawShape(ctx, normalizeShape({...circle, w: 120, h: 60}));
  assert.deepEqual(calls, [
    ['save'], ['set', 'fillStyle', '#137C72'], ['beginPath'],
    ['ellipse', 140, 110, 60, 30, 0, 0, Math.PI * 2], ['fill'], ['restore'],
  ]);
});

test('drawShape fills a closed polygon in board coordinates', () => {
  const {ctx, calls} = recorder();
  drawShape(ctx, normalizeShape(decision));
  assert.deepEqual(calls, [
    ['save'], ['set', 'fillStyle', '#334D82'], ['beginPath'],
    ['moveTo', 350, 80], ['lineTo', 440, 140], ['lineTo', 350, 200], ['lineTo', 260, 140],
    ['closePath'], ['fill'], ['restore'],
  ]);
});

test('drawShape rejects unsupported types and still restores the context', () => {
  const {ctx, calls} = recorder();
  assert.throws(() => drawShape(ctx, {type: 'rect', color: '#000000'}), TypeError);
  assert.deepEqual(calls.at(-1), ['restore']);
});
