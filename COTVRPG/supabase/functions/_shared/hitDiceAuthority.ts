// Porte de HitDiceAuthority.TryApplyServerRoll.
// Gasta 1 dado de vida e recupera PV (limitado ao máximo), autoritativamente.
import { clamp, isObject, readInt, writeLike } from "./sheetJson.ts";

export interface HitDiceApplication {
  dataJson: string;
  remaining: number;
  currentHp: number | null;
  recoveredHp: number;
}

export function tryApplyHitDice(
  dataJson: string,
  dieRoll: number,
  constitutionModifier: number,
): HitDiceApplication | null {
  if (dieRoll < 1) return null;

  let data: unknown;
  try {
    data = JSON.parse(dataJson);
  } catch {
    return null;
  }
  if (!isObject(data)) return null;
  const hp = data.hp;
  if (!isObject(hp)) return null;

  const available = readInt(hp.hitDice);
  if (!available.ok || available.value < 1) return null;

  const remaining = available.value - 1;
  hp.hitDice = writeLike(hp.hitDice, remaining);

  let currentHp: number | null = null;
  let recoveredHp = 0;
  const current = readInt(hp.current);
  const max = readInt(hp.max);
  if (current.ok && max.ok && max.value >= 0) {
    const bounded = clamp(current.value, 0, max.value);
    recoveredHp = Math.min(
      max.value - bounded,
      Math.max(0, dieRoll + constitutionModifier),
    );
    currentHp = bounded + recoveredHp;
    hp.current = writeLike(hp.current, currentHp);
  }

  return {
    dataJson: JSON.stringify(data),
    remaining,
    currentHp,
    recoveredHp,
  };
}
