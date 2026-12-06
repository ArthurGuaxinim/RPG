export const BRUSH_PRESETS = Object.freeze([
  { id: "hard-round", name: "Redondo duro", description: "Cobertura uniforme e borda definida.", mode: "soft", softness: 0, roughness: 0, texture: "grass" },
  { id: "soft", name: "Redondo suave", description: "Transição suave; preset legado compatível.", mode: "soft", softness: 4, roughness: 0, texture: "grass" },
  { id: "organic", name: "Orgânico", description: "Contorno irregular determinístico.", mode: "organic", softness: 0, roughness: 0.4, texture: "grass" },
  { id: "rough-chalk", name: "Giz áspero", description: "Marcas quebradas com grão visível.", mode: "organic", softness: 0, roughness: 0.75, texture: "stone" },
  { id: "granular", name: "Granulado", description: "Pontos densos para superfícies rugosas.", mode: "soft", softness: 0, roughness: 0.55, texture: "dirt" },
  { id: "scattered", name: "Disperso", description: "Marcas separadas ao longo do trajeto.", mode: "soft", softness: 0, roughness: 0.8, texture: "grass" },
  { id: "textured", name: "Texturizado", description: "Padrão ou asset escolhido, com escala e rotação.", mode: "soft", softness: 0, roughness: 0.2, texture: "stone" },
  { id: "broken-edge", name: "Borda quebrada", description: "Borda sutilmente irregular sem granulação interna.", mode: "organic", softness: 0, roughness: 0.28, texture: "sand" }
]);

export function brushPreset(id) {
  return BRUSH_PRESETS.find(preset => preset.id === id) ?? BRUSH_PRESETS[1];
}
