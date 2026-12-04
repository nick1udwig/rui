import { CausalWait } from "../dist/causal.js";
import { Timings } from "../dist/timing.js";
import { CanvasRenderer } from "../dist/renderer.js";
import { scalarOffset } from "../dist/model.js";
function assert(ok, message) {
  if (!ok) throw new Error(message);
}
const I = { xx: 1, yx: 0, xy: 0, yy: 1, tx: 0, ty: 0 },
  rect = { x: 0, y: 0, width: 32, height: 32 };
const red = { red: 1, green: 0, blue: 0, alpha: 1 },
  green = { red: 0, green: 1, blue: 0, alpha: 1 },
  blue = { red: 0, green: 0, blue: 1, alpha: 1 },
  white = { red: 1, green: 1, blue: 1, alpha: 1 };
const solid = (color, area = rect) => ({ SolidRect: { rect: area, color } });
const scene = (
  id,
  primitive,
  children = [],
  opacity = 1,
  transform = I,
  clip = null,
) => ({
  Scene: {
    id: BigInt(id),
    version: 1n,
    primitive,
    children: children.map((id) => ({ kind: "Scene", id: BigInt(id) })),
    opacity,
    transform,
    clip,
    resources: [],
  },
});
function state(records) {
  const all = [
    { Session: { id: 1n, canvas: rect, focus: null, focus_generation: 0n } },
    {
      Surface: {
        id: 2n,
        version: 1n,
        desktop_rect: rect,
        content_size: { width: 32, height: 32 },
        transform: I,
        clip: null,
        opacity: 1,
        stacking_order: 0n,
        mapped: true,
        scene_root: { kind: "Scene", id: 3n },
        visual_coverage: "Complete",
      },
    },
    ...records,
  ];
  return {
    revision: 1n,
    records: new Map(all.map((r) => [Object.values(r)[0].id, r])),
    retired: [],
  };
}
function pixel(canvas, x, y) {
  return [...canvas.getContext("2d").getImageData(x, y, 1, 1).data];
}
function close(actual, expected, message) {
  assert(
    actual.every((v, i) => Math.abs(v - expected[i]) <= 1),
    `${message}: ${actual} != ${expected}`,
  );
}
function rvp(
  ops = [[1, 0, 0], [2, 8, 0], [3, 10, 4, 8, 8], [4, 6, 10, 2, 10, 0, 8], [5]],
) {
  const bytes = new Uint8Array(
      8 + ops.reduce((n, o) => n + 1 + (o.length - 1) * 8, 0),
    ),
    v = new DataView(bytes.buffer);
  v.setUint32(0, 0x52565031);
  v.setUint32(4, ops.length);
  let at = 8;
  for (const o of ops) {
    bytes[at++] = o[0];
    for (const n of o.slice(1)) {
      v.setFloat64(at, n);
      at += 8;
    }
  }
  return bytes;
}
export function checkPixels() {
  for (const status of ["OutcomeUnknown", "OutcomeExpired"]) {
    const wait = new CausalWait();
    wait.begin(1n);
    wait.result(1n, status, null);
    wait.present(100n);
    assert(wait.pending, "native ambiguous status released an edit");
    wait.clear();
  }

  const causal = new CausalWait();
  causal.begin(1n);
  causal.result(1n, "Applied", 3n);
  causal.present(2n);
  assert(causal.pending, "result bypassed causal presentation");
  causal.present(3n);
  assert(!causal.pending, "causal presentation did not release");
  causal.begin(2n);
  causal.present(5n);
  causal.result(2n, "Applied", 4n);
  assert(!causal.pending, "presentation-before-result blocked edit");
  causal.begin(3n);
  causal.result(9n, "Rejected", null);
  assert(causal.pending, "foreign result retired command");
  causal.result(3n, "Unknown", null);
  assert(causal.pending, "unknown outcome permitted fresh edit");
  causal.clear();
  causal.begin(4n);
  causal.result(4n, "Applied", 4n);
  assert(causal.pending, "old scope presentation unlocked command");
  causal.result(4n, "Rejected", null);
  assert(!causal.pending, "rejection blocked known context");
  const canvas = document.createElement("canvas");
  document.body.append(canvas);
  const timings = new Timings(5);
  for (let i = 0; i < 8; i++) timings.record("receipt", BigInt(i), i);
  const report = timings.report();
  assert(
    report.dropped === 3 && report.samples[0].revision === "3",
    "timing ring overflow",
  );
  report.samples[0].revision = "0";
  assert(
    timings.report().samples[0].revision === "3",
    "timing report aliases recorder",
  );
  timings.clear();
  timings.command(1n);
  timings.present(7n);
  timings.result(1n, 7n, "Applied");
  assert(
    timings.report().stages.actionToPresentation.count === 1,
    "late causal result lost presentation",
  );
  timings.command(2n);
  timings.result(2n, null, "Rejected");
  timings.present(8n);
  assert(
    timings.report().stages.actionToPresentation.count === 1,
    "rejection claimed presentation",
  );
  timings.command(3n);
  timings.disconnect();
  timings.present(9n);
  assert(
    timings.report().correlationDropped === 1,
    "disconnect retained timing command",
  );
  timings.clear();
  let renderer = new CanvasRenderer(canvas, undefined, timings);
  const render = (records, resource = () => rvp()) => {
    renderer.dispose();
    renderer = new CanvasRenderer(canvas);
    renderer.render(
      state(records),
      { width: 32, height: 32, origin: { x: 0, y: 0 }, scale: 1 },
      resource,
    );
  };
  const segments = [
    [2, 4, 22, 16, 0.5, 0, 0, 0.5],
    [22, 4, 2, 16, 0, 0, 0.75, 0.75],
    [12, 10, 12, 10, 0, 1, 0, 1],
  ];
  const transform = { ...I, tx: 1.25 },
    clip = { x: 4, y: 2, width: 16, height: 18 };
  render([
    scene(
      3,
      { SegmentBatch: { segments, width: 3, minimum_length: 2 } },
      [],
      0.6,
      transform,
      clip,
    ),
  ]);
  const segmentPixels = canvas
    .getContext("2d")
    .getImageData(0, 0, 32, 32)
    .data.slice();
  render([
    scene(3, "Group", [4, 5, 6], 0.6, transform, clip),
    ...segments.map((s, i) => {
      const dx = s[2] - s[0],
        dy = s[3] - s[1],
        length = Math.hypot(dx, dy);
      const xx = length > 0 ? dx / length : 1,
        yx = length > 0 ? dy / length : 0;
      return scene(
        i + 4,
        solid(
          { red: s[4], green: s[5], blue: s[6], alpha: s[7] },
          { x: 0, y: -1.5, width: Math.max(length, 2), height: 3 },
        ),
        [],
        1,
        { xx, yx, xy: -yx, yy: xx, tx: s[0], ty: s[1] },
      );
    }),
  ]);
  const expandedPixels = canvas
    .getContext("2d")
    .getImageData(0, 0, 32, 32).data;
  assert(
    segmentPixels.every((v, i) => v === expandedPixels[i]),
    "segment batch composition differs from expanded rectangles",
  );
  render([
    scene(3, "Group", [4, 5]),
    scene(4, solid(green)),
    scene(5, solid({ red: 0.5, green: 0, blue: 0, alpha: 0.5 })),
  ]);
  close(pixel(canvas, 10, 10), [188, 188, 0, 255], "linear source-over");
  render([
    scene(3, "Group", [4, 5]),
    scene(4, solid(white)),
    scene(5, "Group", [6, 7], 0.5),
    scene(6, solid(red)),
    scene(7, solid(blue, { x: 8, y: 8, width: 16, height: 16 })),
  ]);
  close(pixel(canvas, 4, 4), [255, 188, 188, 255], "isolated group outside");
  close(pixel(canvas, 12, 12), [188, 188, 255, 255], "isolated group overlap");
  render([
    scene(3, {
      LinearGradient: {
        rect,
        start: { x: 0, y: 0 },
        end: { x: 31, y: 0 },
        stops: [
          { offset: 0, color: red },
          { offset: 1, color: blue },
        ],
        spread: "Pad",
      },
    }),
  ]);
  close(pixel(canvas, 15, 15), [188, 0, 188, 255], "linear gradient midpoint");
  render([
    scene(3, {
      LinearGradient: {
        rect,
        start: { x: 0, y: 0 },
        end: { x: 1, y: 0 },
        stops: [
          { offset: 0, color: red },
          { offset: 0.5, color: green },
          { offset: 0.5, color: blue },
          { offset: 1, color: blue },
        ],
        spread: "Pad",
      },
    }),
  ]);
  close(
    pixel(canvas, 0, 1),
    [0, 0, 255, 255],
    "duplicate gradient stops select last",
  );
  render([
    scene(3, {
      RadialGradient: {
        rect,
        center: { x: 15.5, y: 15.5 },
        inner_radius: 0,
        outer_radius: 16,
        stops: [
          { offset: 0, color: red },
          { offset: 1, color: blue },
        ],
        spread: "Pad",
      },
    }),
  ]);
  close(pixel(canvas, 15, 15), [255, 0, 0, 255], "radial center");
  const transparent = { red: 0, green: 0, blue: 0, alpha: 0 };
  const stopCases = [
    [0],
    [0, 1],
    [0, 0.5, 1],
    [0, 0.5, 0.5, 1],
    [0, 0.5 - 1e-8, 0.5, 0.5 + 1e-8, 1],
    [0, 0, 0],
    [0.5, 0.5, 0.5],
    [1, 1, 1],
    ...[17, 257, 4096].map((count) =>
      Array.from(
        { length: count },
        (_, i) => Math.floor(i / 2) / Math.floor((count - 1) / 2),
      ),
    ),
  ].map((offsets) =>
    offsets.map((offset, i) => ({
      offset,
      color: [red, green, blue, transparent][i % 4],
    })),
  );
  stopCases.push([
    { offset: 0, color: transparent },
    { offset: 1, color: transparent },
  ]);
  let gradientReferenceFrames = 0;
  for (const stops of stopCases)
    for (const radial of [false, true])
      for (const degenerate of [false, true]) {
        const gradient = radial
          ? {
              RadialGradient: {
                rect,
                center: { x: 16.5, y: 16.5 },
                inner_radius: 4,
                outer_radius: degenerate ? 4 : 12,
                stops,
                spread: "Pad",
              },
            }
          : {
              LinearGradient: {
                rect,
                start: { x: 8.5, y: 0 },
                end: { x: degenerate ? 8.5 : 24.5, y: 0 },
                stops,
                spread: "Pad",
              },
            };
        const records = [scene(3, gradient)];
        render(records);
        const referenceCanvas = document.createElement("canvas"),
          reference = new CanvasRenderer(
            referenceCanvas,
            undefined,
            undefined,
            false,
          );
        reference.render(
          state(records),
          { width: 32, height: 32, origin: { x: 0, y: 0 }, scale: 1 },
          () => rvp(),
        );
        const expected = referenceCanvas
            .getContext("2d")
            .getImageData(0, 0, 32, 32).data,
          actual = canvas.getContext("2d").getImageData(0, 0, 32, 32).data;
        assert(
          actual.every((value, i) => value === expected[i]),
          `gradient lookup differs: ${stops.length} stops, radial=${radial}, degenerate=${degenerate}`,
        );
        reference.dispose();
        gradientReferenceFrames++;
      }
  render([
    scene(3, "Group", [4], 1, I, { x: 4, y: 4, width: 8, height: 8 }),
    scene(4, solid(red), [], 1, { ...I, tx: 2, ty: 2 }),
  ]);
  close(pixel(canvas, 2, 6), [0, 0, 0, 0], "ancestor clip");
  close(pixel(canvas, 6, 6), [255, 0, 0, 255], "transformed content in clip");
  const radii = {
    top_left: { width: 8, height: 8 },
    top_right: { width: 8, height: 8 },
    bottom_left: { width: 8, height: 8 },
    bottom_right: { width: 8, height: 8 },
  };
  render([scene(3, { RoundedRect: { rect, radii, color: red } })]);
  close(pixel(canvas, 0, 0), [0, 0, 0, 0], "rounded corner");
  close(pixel(canvas, 15, 15), [255, 0, 0, 255], "rounded interior");
  render([scene(3, { Border: { rect, radii, width: 2, color: red } })]);
  close(pixel(canvas, 15, 15), [0, 0, 0, 0], "inward border interior");
  close(pixel(canvas, 15, 0), [255, 0, 0, 255], "inward border edge");
  const digest = Array(32).fill(1);
  render([
    scene(3, {
      FillPath: { resource: digest, color: green, fill_rule: "Nonzero" },
    }),
  ]);
  close(pixel(canvas, 4, 4), [0, 255, 0, 255], "RVP quadratic/cubic fill");
  render([
    scene(3, {
      StrokePath: {
        resource: digest,
        color: blue,
        width: 2,
        cap: "Butt",
        join: "Miter",
        miter_limit: 4,
        dash_lengths: [],
        dash_offset: 0,
      },
    }),
  ]);
  close(pixel(canvas, 4, 0), [0, 0, 255, 255], "RVP stroke");
  render([
    scene(3, {
      GlyphRun: {
        font: { Outline: digest },
        size: 2,
        glyph_ids: [0],
        positions: [{ x: 3, y: 3 }],
        scalar_clusters: [0n],
        color: red,
      },
    }),
  ]);
  close(
    pixel(canvas, 11, 11),
    [255, 0, 0, 255],
    "source outline glyph size/position",
  );
  renderer.render(
    state([scene(3, solid(blue))]),
    { width: 32, height: 32, origin: { x: 0, y: 0 }, scale: 1 },
    () => rvp(),
  );
  close(
    pixel(canvas, 11, 11),
    [0, 0, 255, 255],
    "same IDs after session replacement cannot reuse stale masks",
  );
  render(
    [
      scene(3, {
        StrokePath: {
          resource: digest,
          color: blue,
          width: 4,
          cap: "Round",
          join: "Round",
          miter_limit: 1,
          dash_lengths: [],
          dash_offset: 0,
        },
      }),
    ],
    () => rvp([[1, 4, 4], [2, 4, 4], [5]]),
  );
  close(pixel(canvas, 4, 4), [0, 0, 0, 0], "zero-length round stroke is empty");
  render(
    [
      scene(3, {
        StrokePath: {
          resource: digest,
          color: blue,
          width: 2,
          cap: "Butt",
          join: "Miter",
          miter_limit: 1,
          dash_lengths: [4, 4],
          dash_offset: 2,
        },
      }),
    ],
    () =>
      rvp([
        [1, 0, 4],
        [2, 24, 4],
      ]),
  );
  close(
    pixel(canvas, 1, 4),
    [0, 0, 255, 255],
    "positive dash phase starts inside the first dash",
  );
  close(pixel(canvas, 3, 4), [0, 0, 0, 0], "dash gap");
  render([scene(3, { Border: { rect, radii, width: 0, color: red } })]);
  close(pixel(canvas, 0, 8), [0, 0, 0, 0], "zero-width border is empty");
  assert(scalarOffset("A😀éאב", 3) === 2n, "UTF-16 to Unicode scalars");
  let rejected = false;
  try {
    scalarOffset("A😀", 2);
  } catch {
    rejected = true;
  }
  assert(rejected, "split surrogate accepted");
  const viewport = { width: 32, height: 32, origin: { x: 0, y: 0 }, scale: 1 };
  renderer.dispose();
  renderer = new CanvasRenderer(canvas, 1 << 20);
  const warm = state([scene(3, solid(red))]);
  renderer.render(warm, viewport, () => rvp());
  const first = renderer.allocationStats();
  for (let i = 0; i < 40; i++) {
    const changed = state([scene(3, solid(i % 2 ? green : blue))]);
    changed.revision = BigInt(i + 2);
    renderer.render(changed, viewport, () => rvp());
    close(
      pixel(canvas, 4, 4),
      i % 2 ? [0, 255, 0, 255] : [0, 0, 255, 255],
      "paint-only update",
    );
  }
  const warmStats = renderer.allocationStats();
  assert(
    warmStats.frameAllocations === first.frameAllocations &&
      warmStats.outputAllocations === first.outputAllocations,
    "warm frame allocation churn",
  );
  assert(
    warmStats.maskBuilds === first.maskBuilds && warmStats.maskHits >= 40,
    "paint-only update rebuilt coverage",
  );
  // Clear pixels after removal, then recompute clipping/transform under same ID.
  renderer.render(state([scene(3, "Group")]), viewport, () => rvp());
  close(
    pixel(canvas, 4, 4),
    [0, 0, 0, 0],
    "retired pixels survived reused frame",
  );
  renderer.render(
    state([
      scene(
        3,
        solid(red),
        [],
        0.5,
        { ...I, tx: 8 },
        { x: 0, y: 0, width: 8, height: 8 },
      ),
    ]),
    viewport,
    () => rvp(),
  );
  close(pixel(canvas, 4, 4), [0, 0, 0, 0], "old transform mask survived");
  close(
    pixel(canvas, 10, 4),
    [255, 0, 0, 128],
    "changed transform and opacity",
  );
  assert(
    renderer.allocationStats().peakBytes <= 1 << 20,
    "owned renderer ceiling exceeded",
  );
  renderer.reset();
  assert(
    renderer.allocationStats().ownedBytes === 0,
    "scope reset retained derived ownership",
  );
  renderer.render(state([scene(3, solid(green))]), viewport, () => rvp());
  close(
    pixel(canvas, 4, 4),
    [0, 255, 0, 255],
    "same ID after scope reset reused unrelated pixels",
  );
  for (const size of [16, 48, 32])
    renderer.render(
      state([scene(3, solid(red))]),
      { ...viewport, width: size, height: size },
      () => rvp(),
    );
  const unchanged = state([scene(3, solid(red))]);
  renderer.render(unchanged, viewport, () => rvp());
  const builds = renderer.allocationStats().nodeBuilds;
  renderer.render(unchanged, viewport, () => rvp());
  assert(
    renderer.allocationStats().nodeBuilds === builds &&
      renderer.allocationStats().nodeHits > 0,
    "unchanged nodes recompiled",
  );
  const batchState = state([
    scene(3, {
      SegmentBatch: {
        segments: structuredClone(segments),
        width: 3,
        minimum_length: 2,
      },
    }),
  ]);
  renderer.render(batchState, viewport, () => rvp());
  const batchBuilds = renderer.allocationStats().nodeBuilds;
  batchState.records.get(3n).Scene.version++;
  renderer.render(batchState, viewport, () => rvp());
  assert(
    renderer.allocationStats().nodeBuilds === batchBuilds,
    "batch version rebuilt unchanged segments",
  );
  const referenceCanvas = document.createElement("canvas");
  const referenceRenderer = new CanvasRenderer(
    referenceCanvas,
    1 << 20,
    undefined,
    false,
  );
  for (let frame = 0; frame < 20; frame++) {
    const node = batchState.records.get(3n).Scene;
    node.version++;
    node.primitive.SegmentBatch.segments[0][0] = frame % 7;
    node.primitive.SegmentBatch.segments[1][4] = frame % 2 ? 0.25 : 0;
    node.transform.tx = frame % 3;
    node.opacity = frame % 2 ? 0.5 : 1;
    node.clip = frame % 4 ? null : { x: 0, y: 0, width: 16, height: 32 };
    renderer.render(batchState, viewport, () => rvp());
    referenceRenderer.render(batchState, viewport, () => rvp());
    const actual = canvas.getContext("2d").getImageData(0, 0, 32, 32).data;
    const expected = referenceCanvas
      .getContext("2d")
      .getImageData(0, 0, 32, 32).data;
    assert(
      actual.every((value, index) => value === expected[index]),
      "cached segment update differs from reference",
    );
  }
  referenceRenderer.dispose();
  unchanged.records.get(3n).Scene.transform = { ...I, tx: 8 };
  renderer.render(unchanged, viewport, () => rvp());
  close(
    pixel(canvas, 4, 4),
    [0, 0, 0, 0],
    "mutated transform reused compiled node",
  );
  renderer.dispose();
  assert(
    renderer.allocationStats().ownedBytes === 0,
    "disposed renderer retains buffers",
  );
  let limited = false;
  try {
    renderer.render(
      state([scene(3, solid(red))]),
      { width: 4096, height: 4096, origin: { x: 0, y: 0 }, scale: 1 },
      () => rvp(),
    );
  } catch {
    limited = true;
  }
  assert(limited, "pixel ceiling ignored");
  renderer.dispose();
  assert(
    canvas.width === 0 && canvas.height === 0,
    "canvas retained after disposal",
  );
  canvas.remove();
  return {
    primitives: 10,
    linearBlending: true,
    gradientReferenceFrames,
    isolatedOpacity: true,
    clips: true,
    sourceGlyphs: true,
    unicodeScalars: true,
    limitsAndDisposal: true,
    boundedTimings: true,
    frameAndCoverageReuse: true,
  };
}
