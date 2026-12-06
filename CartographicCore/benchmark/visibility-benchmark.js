import { performance } from "node:perf_hooks";
import {
  createAngularSegmentQuery,
  visibilityPolygon
} from "../src/index.js";

function makeSegments(count) {
  const segments = [];
  for (let index = 0; index < count; index++) {
    const angle = index * Math.PI * 2 / count;
    const radius = 500 + (index % 40);
    segments.push({
      a: { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius },
      b: { x: Math.cos(angle + 0.003) * radius * 1.01, y: Math.sin(angle + 0.003) * radius * 1.01 }
    });
  }
  return segments;
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

const scenarios = [
  { name: "pequeno", segments: 100, origins: 96 },
  { name: "medio", segments: 1000, origins: 96 },
  { name: "grande", segments: 10_000, origins: 1 }
];

const environment = {
  runtime: process.version,
  platform: process.platform,
  arch: process.arch
};

console.log(JSON.stringify({ environment, results: [] }, null, 2));

for (const scenario of scenarios) {
  const segments = makeSegments(scenario.segments);
  const origin = { x: 0, y: 0 };
  const directTimes = [];
  const indexedTimes = [];

  for (let repeat = 0; repeat < 3; repeat++) {
    let directStart = performance.now();
    for (let index = 0; index < scenario.origins; index++) {
      visibilityPolygon(origin, 700, segments, { samplesPerCircle: 96 });
    }
    directTimes.push(performance.now() - directStart);

    let indexedStart = performance.now();
    const index = createAngularSegmentQuery(segments, origin);
    for (let rayIndex = 0; rayIndex < scenario.origins; rayIndex++) {
      if (index) {
        visibilityPolygon(origin, 700, segments, {
          samplesPerCircle: 96,
          visitSegmentsForRay(direction, visitSegment, angle) {
            index.visit(angle, visitSegment);
          }
        });
      } else {
        visibilityPolygon(origin, 700, segments, { samplesPerCircle: 96 });
      }
    }
    indexedTimes.push(performance.now() - indexedStart);
  }

  console.log(JSON.stringify({
    scenario: scenario.name,
    segmentCount: scenario.segments,
    rayCount: scenario.origins * 96,
    directMedianMs: median(directTimes),
    indexedMedianMs: median(indexedTimes),
    indexEnabled: Boolean(createAngularSegmentQuery(segments, origin))
  }));
}
