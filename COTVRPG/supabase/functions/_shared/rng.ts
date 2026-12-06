// RNG criptográfico sem viés — equivale a RandomNumberGenerator.GetInt32(n)
// do .NET: retorna um inteiro uniforme em [0, maxExclusive).
export function secureRandInt(maxExclusive: number): number {
  if (maxExclusive <= 0) throw new RangeError("maxExclusive deve ser > 0");
  // Rejeição para eliminar o viés do módulo (sides <= 100000 < 2^32).
  const limit = Math.floor(0x1_0000_0000 / maxExclusive) * maxExclusive;
  const buf = new Uint32Array(1);
  let x: number;
  do {
    crypto.getRandomValues(buf);
    x = buf[0];
  } while (x >= limit);
  return x % maxExclusive;
}

// Rola um dado de `sides` lados: inteiro em [1, sides].
export function rollDie(sides: number): number {
  return secureRandInt(sides) + 1;
}
