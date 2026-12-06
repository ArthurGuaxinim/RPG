// Utilitários para ler/escrever campos do data_json da ficha, replicando o
// comportamento do System.Text.Json / JsonNode usado no .NET.

export type Json = Record<string, unknown>;

export function isObject(v: unknown): v is Json {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

// TryReadInt: aceita número inteiro ou string numérica. `fallback` indefinido
// significa "obrigatório" (ausente => falha); definido => usado quando ausente.
export function readInt(
  node: unknown,
  fallback?: number,
): { ok: boolean; value: number } {
  if (node === null || node === undefined) {
    return fallback !== undefined
      ? { ok: true, value: fallback }
      : { ok: false, value: 0 };
  }
  if (typeof node === "number") {
    return Number.isInteger(node)
      ? { ok: true, value: node }
      : { ok: false, value: 0 };
  }
  if (typeof node === "string") {
    const trimmed = node.trim();
    if (/^[+-]?\d+$/.test(trimmed)) {
      return { ok: true, value: parseInt(trimmed, 10) };
    }
  }
  return { ok: false, value: 0 };
}

export function readString(node: unknown): string | null {
  return typeof node === "string" ? node : null;
}

// WriteLike: se o valor existente era string, grava string; senão, número.
export function writeLike(existing: unknown, value: number): string | number {
  return typeof existing === "string" ? String(value) : value;
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}
