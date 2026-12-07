import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeSegments,
  segmentIntersection,
  nearestRayIntersection,
  createAngularSegmentQuery,
  visibilityPolygon,
  createGeometryCache
} from "../src/index.js";
import * as atlasGeometry from "../../CriadorDeMapas/wwwroot/src/geometry.js";
import { createAngularSegmentQuery as atlasAngularIndex } from "../../CriadorDeMapas/wwwroot/src/geometry.js";

const near = (a, b, tolerance = 1e-7) => Math.abs(a - b) <= tolerance;

test("geometria vazia e segmentos degenerados são tratados", () => {
  assert.deepEqual(normalizeSegments([]), []);
  assert.equal(nearestRayIntersection({ x: 0, y: 0 }, { x: 1, y: 0 }, []), null);
  assert.equal(segmentIntersection({ x: 0, y: 0 }, { x: 1, y: 0 },
    { x: 1, y: 1 }, { x: 1, y: 1 }), null);
});

test("interseção encontra uma parede isolada", () => {
  const hit = segmentIntersection({ x: 0, y: 0 }, { x: 1, y: 0 },
    { x: 5, y: -2 }, { x: 5, y: 2 });
  assert.ok(hit);
  assert.ok(near(hit.x, 5));
  assert.ok(near(hit.y, 0));
});

test("raio retorna a interseção mais próxima", () => {
  const hit = nearestRayIntersection(
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    [
      { a: { x: 20, y: -5 }, b: { x: 20, y: 5 } },
      { a: { x: 10, y: -5 }, b: { x: 10, y: 5 } }
    ],
    100
  );
  assert.ok(hit);
  assert.ok(near(hit.distance, 10));
  assert.ok(near(hit.x, 10));
});

test("segmentos paralelos e colineares não criam interseção falsa", () => {
  assert.equal(segmentIntersection({ x: 0, y: 0 }, { x: 1, y: 0 },
    { x: 2, y: 1 }, { x: 8, y: 1 }), null);
  assert.equal(segmentIntersection({ x: 0, y: 0 }, { x: 1, y: 0 },
    { x: -10, y: 0 }, { x: 10, y: 0 }), null);
});

test("origem sobre segmento não produz interseção negativa", () => {
  const hit = segmentIntersection({ x: 5, y: 0 }, { x: 1, y: 0 },
    { x: 5, y: -2 }, { x: 5, y: 2 });
  assert.ok(hit);
  assert.ok(near(hit.distance, 0));
});

test("polígono vazio, parede, canto e recinto têm geometria válida", () => {
  const origin = { x: 0, y: 0 };
  const scenarios = [
    [],
    [{ a: { x: 40, y: -30 }, b: { x: 40, y: 30 } }],
    [
      { a: { x: 40, y: -30 }, b: { x: 40, y: 30 } },
      { a: { x: 40, y: 30 }, b: { x: 70, y: 30 } }
    ],
    [
      { a: { x: 40, y: -40 }, b: { x: 40, y: 40 } },
      { a: { x: 40, y: 40 }, b: { x: 100, y: 40 } },
      { a: { x: 100, y: 40 }, b: { x: 100, y: -40 } },
      { a: { x: 100, y: -40 }, b: { x: 40, y: -40 } }
    ]
  ];
  for (const segments of scenarios) {
    const polygon = visibilityPolygon(origin, 100, segments, { samplesPerCircle: 60 });
    if (segments.length) {
      assert.ok(polygon.length >= 3);
      assert.ok(polygon.every(point => Number.isFinite(point.x) && Number.isFinite(point.y)));
      assert.ok(polygon.every(point => Math.hypot(point.x - origin.x, point.y - origin.y) <= 100 + 1e-7));
    } else {
      assert.ok(polygon.length >= 3);
      assert.ok(polygon.every(point => near(Math.hypot(point.x, point.y), 100)));
    }
  }
});

test("índice angular retorna os mesmos candidatos que o cálculo direto", () => {
  const origin = { x: 0, y: 0 };
  const segments = [
    { a: { x: 40, y: -30 }, b: { x: 40, y: 30 } },
    { a: { x: -40, y: 20 }, b: { x: -20, y: 20 } },
    { a: { x: 20, y: 70 }, b: { x: 20, y: 90 } }
  ];
  const direct = visibilityPolygon(origin, 100, segments, { samplesPerCircle: 96 });
  const index = createAngularSegmentQuery(segments, origin);
  assert.ok(index);
  const optimized = visibilityPolygon(origin, 100, segments, {
    samplesPerCircle: 96,
    visitSegmentsForRay(direction, visitSegment, angle) {
      index.visit(angle, visitSegment);
    }
  });
  assert.equal(direct.length, optimized.length);
  for (let i = 0; i < direct.length; i++) {
    assert.ok(near(direct[i].x, optimized[i].x));
    assert.ok(near(direct[i].y, optimized[i].y));
  }
});

test("índice angular usa fallback quando excede limites", () => {
  const origin = { x: 0, y: 0 };
  const segments = Array.from({ length: 30_000 }, (_, index) => ({
    a: { x: -10 - index * 0.0001, y: -10 - index * 0.0001 },
    b: { x: 10 + index * 0.0001, y: 10 + index * 0.0001 }
  }));
  assert.equal(createAngularSegmentQuery(segments, origin), null);
});

test("API pública do núcleo preserva a assinatura consumida pelo adaptador ATLAS", () => {
  const origin = { x: 12.5, y: -18.25 };
  const radius = 180;
  const segments = [
    { a: { x: 40, y: -30 }, b: { x: 40, y: 30 } },
    { a: { x: 40, y: 30 }, b: { x: 80, y: 30 } },
    { a: { x: -40, y: 20 }, b: { x: -20, y: 20 } },
    { a: { x: 20, y: 70 }, b: { x: 20, y: 90 } }
  ];
  const direct = visibilityPolygon(origin, radius, segments, { samplesPerCircle: 96 });
  const reference = atlasGeometry.visibilityPolygon(origin, radius, segments, 96);
  assert.equal(direct.length, reference.length);
  for (let index = 0; index < direct.length; index++) {
    assert.ok(near(direct[index].x, reference[index].x));
    assert.ok(near(direct[index].y, reference[index].y));
  }

  const ray = segmentIntersection(origin, { x: 1, y: 0 },
    { x: 40, y: -30 }, { x: 40, y: 30 });
  const atlasRay = atlasGeometry.segmentIntersection(origin, { x: 1, y: 0 },
    { x: 40, y: -30 }, { x: 40, y: 30 });
  assert.ok(ray && atlasRay);
  assert.ok(near(ray.x, atlasRay.x));
  assert.ok(near(ray.y, atlasRay.y));
  assert.ok(near(ray.distance, atlasRay.distance));

  const atlasIndex = atlasAngularIndex(segments, origin);
  const index = createAngularSegmentQuery(segments, origin);
  assert.equal(Boolean(index), Boolean(atlasIndex));
});

test("cache limita, invalida e desativa explicitamente", () => {
  const cache = createGeometryCache({ maxEntries: 2, maxBytes: 1024 });
  cache.set("a", "valor-a", 100);
  cache.set("b", "valor-b", 100);
  assert.equal(cache.get("a"), "valor-a");
  cache.set("c", "valor-c", 100);
  assert.equal(cache.has("b"), false);
  assert.equal(cache.has("a"), true);
  assert.equal(cache.delete("a"), true);
  assert.equal(cache.has("a"), false);
  cache.clear();
  assert.deepEqual(cache.stats(), { entries: 0, bytes: 0 });
});

test("entradas inválidas são rejeitadas", () => {
  assert.throws(() => nearestRayIntersection(
    { x: 0, y: 0 }, { x: 0, y: 0 }, []), /direção/);
  assert.throws(() => nearestRayIntersection(
    { x: 0, y: 0 }, { x: 1, y: 0 }, [], 0), /distância máxima/);
  assert.throws(() => visibilityPolygon(
    { x: 0, y: 0 }, 100, [], { samplesPerCircle: 2 }), /samplesPerCircle/);
  assert.throws(() => normalizeSegments({}), /coleção/);
});

test("normalização angular trata valores negativos e múltiplas voltas", async () => {
  const { normalizeAngle } = await import("../src/index.js");
  const tau = Math.PI * 2;
  assert.ok(near(normalizeAngle(-0.25), tau - 0.25));
  assert.ok(near(normalizeAngle(tau * 3 + 0.5), 0.5));
  assert.throws(() => normalizeAngle(Number.NaN), /Ângulo/);
});

test("interseção rejeita coordenadas e tolerâncias inválidas", () => {
  assert.throws(() => segmentIntersection(
    { x: Number.NaN, y: 0 }, { x: 1, y: 0 },
    { x: 5, y: -1 }, { x: 5, y: 1 }
  ), /Ponto/);
  assert.throws(() => nearestRayIntersection(
    { x: 0, y: 0 }, { x: 1, y: 0 }, [], Infinity, -1
  ), /Tolerância/);
});
