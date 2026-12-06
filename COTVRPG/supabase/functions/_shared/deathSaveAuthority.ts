// Porte de DeathSaveAuthority.TryApplyServerRoll.
// Aplica o resultado de um Teste Contra a Morte à ficha, de forma autoritativa.
import { isObject, readInt, readString, writeLike } from "./sheetJson.ts";

export interface DeathSaveApplication {
  dataJson: string;
  successes: number;
  failures: number;
  state: string;
  currentHp: number;
  consequence: string;
}

export function tryApplyDeathSave(
  dataJson: string,
  naturalRoll: number,
): DeathSaveApplication | null {
  if (naturalRoll < 1 || naturalRoll > 20) return null;

  let data: unknown;
  try {
    data = JSON.parse(dataJson);
  } catch {
    return null;
  }
  if (!isObject(data)) return null;
  const hp = data.hp;
  if (!isObject(hp)) return null;

  const current = readInt(hp.current);
  const max = readInt(hp.max);
  const succ = readInt(hp.deathSuccesses, 0);
  const fail = readInt(hp.deathFailures, 0);
  if (
    !current.ok || !max.ok || max.value < 1 || !succ.ok || !fail.ok ||
    (hp.deathState !== null && hp.deathState !== undefined &&
      readString(hp.deathState) === null)
  ) {
    return null;
  }

  let currentHp = current.value;
  let successes = succ.value;
  let failures = fail.value;
  let state = readString(hp.deathState) ?? "active";

  if (
    successes < 0 || successes > 3 || failures < 0 || failures > 3 ||
    state !== "active" || successes === 3 || failures === 3
  ) {
    return null;
  }

  let consequence = "";
  if (naturalRoll === 20) {
    successes = 0;
    failures = 0;
    state = "active";
    currentHp = Math.min(max.value, Math.max(0, currentHp) + 1);
    hp.current = writeLike(hp.current, currentHp);
    consequence = "Natural 20: recupera 1 PV e limpa os marcadores.";
  } else if (naturalRoll === 1) {
    failures = Math.min(3, failures + 2);
    state = failures === 3 ? "dead" : "active";
    consequence = state === "dead"
      ? "Natural 1: duas falhas — personagem morreu."
      : "Natural 1: contabiliza duas falhas.";
  } else if (naturalRoll >= 10) {
    successes = Math.min(3, successes + 1);
    state = successes === 3 ? "stabilized" : "active";
    consequence = state === "stabilized"
      ? "Personagem estabilizado após três sucessos."
      : "Sucesso no Teste Contra a Morte.";
  } else {
    failures = Math.min(3, failures + 1);
    state = failures === 3 ? "dead" : "active";
    consequence = state === "dead"
      ? "Personagem morreu após três falhas."
      : "Falha no Teste Contra a Morte.";
  }

  hp.deathSuccesses = successes;
  hp.deathFailures = failures;
  hp.deathState = state;

  return {
    dataJson: JSON.stringify(data),
    successes,
    failures,
    state,
    currentHp,
    consequence,
  };
}
