// Formato de transporte (camelCase) — igual ao que o frontend já envia/recebe.

export interface RollModifier {
  label: string;
  value: number;
}

export interface RollDetails {
  name: string;
  rollType: string;
  diceExpression: string;
  rolls: number[];
  alternateRolls: number[];
  modifiers: RollModifier[];
  total: number;
  mode: string;
  discardedRolls?: number[] | null;
  formula?: string | null;
  naturalRoll?: number | null;
  natural1?: boolean;
  natural20?: boolean;
  attribute?: string | null;
  proficiencyBonus?: number | null;
  characterSheetId?: string | null;
}

export interface ChatSendRequest {
  content?: string | null;
  messageType?: string | null;
  rollDetails?: RollDetails | null;
}
