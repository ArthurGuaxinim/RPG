using System.Globalization;
using System.Text.Json;

namespace COTVRPG.Api.Domain;

public static class RollModifierAuthority
{
    private static readonly string[] AttributeKeys =
        ["strength", "dexterity", "constitution", "intelligence", "wisdom", "charisma"];

    public static bool TryResolve(CampaignRollDetails request, JsonElement sheetData,
        out CampaignRollModifier[] modifiers)
    {
        modifiers = [];
        if (request.Modifiers is null || !TryGetObject(sheetData, out _))
            return false;

        switch (request.RollType)
        {
            case "Atributo":
                if (!TryAttributeKey(request.Attribute, out var attributeKey) ||
                    !TryGetAttributeModifier(sheetData, attributeKey, out var attributeModifier))
                    return false;
                modifiers = SingleIfNonZero($"Modificador de {request.Name}", attributeModifier);
                return MatchModifiers(request.Modifiers, modifiers);

            case "Salvaguarda":
                if (!TryAttributeKey(request.Attribute, out attributeKey) ||
                    !TryGetAttributeModifier(sheetData, attributeKey, out attributeModifier))
                    return false;
                modifiers = [new($"Atributo {attributeKey}", attributeModifier)];
                if (TryGetObjectProperty(sheetData, "savingThrows", out var savingThrows) &&
                    TryGetObjectProperty(savingThrows, attributeKey, out var savingThrow))
                {
                    if (GetBoolean(savingThrow, "proficient") &&
                        TryGetProficiency(sheetData, out var proficiency))
                        modifiers = AppendIfNonZero(modifiers, "Proficiência", proficiency);
                    modifiers = AppendIfNonZero(modifiers, "Bônus adicional",
                        GetNumber(savingThrow, "bonus"));
                }
                return MatchModifiers(request.Modifiers, modifiers);

            case "Perícia":
                if (!TryGetObjectProperty(sheetData, "skills", out var skills) ||
                    !TryGetObjectProperty(skills, request.Name, out var skill))
                    return false;
                var skillAttribute = GetString(skill, "attribute");
                if (string.IsNullOrWhiteSpace(skillAttribute))
                    skillAttribute = DefaultSkillAttribute(request.Name);
                if (!TryAttributeKey(skillAttribute, out attributeKey) ||
                    !TryGetAttributeModifier(sheetData, attributeKey, out attributeModifier))
                    return false;
                modifiers = [new($"Atributo {attributeKey}", attributeModifier)];
                if (GetBoolean(skill, "expertise") || GetBoolean(skill, "proficient"))
                {
                    if (!TryGetProficiency(sheetData, out var skillProficiency))
                        return false;
                    modifiers = AppendIfNonZero(modifiers,
                        GetBoolean(skill, "expertise") ? "Expertise" : "Proficiência",
                        skillProficiency * (GetBoolean(skill, "expertise") ? 2 : 1));
                }
                var skillOverride = GetNumber(skill, "override", "value", null);
                modifiers = AppendIfNonZero(modifiers, "Bônus adicional",
                    skillOverride ?? GetNumber(skill, "bonus"));
                return MatchModifiers(request.Modifiers, modifiers);

            case "Iniciativa":
                if (!TryGetAttributeModifier(sheetData, "dexterity", out var dexterityModifier))
                    return false;
                var initiative = GetOverride(sheetData, "initiative") ??
                                 (HasLegacyOverride(sheetData, "initiative")
                                     ? GetNumber(sheetData, "initiative", dexterityModifier)
                                     : dexterityModifier);
                modifiers = SingleIfNonZero("Bônus de iniciativa", initiative);
                return MatchModifiers(request.Modifiers, modifiers);

            case "Dados de Vida":
                if (!TryResolveHitDice(sheetData, request.DiceExpression))
                    return false;
                if (!TryGetAttributeModifier(sheetData, "constitution", out var constitutionModifier))
                    return false;
                modifiers = SingleIfNonZero("Modificador de Constituição", constitutionModifier);
                return MatchModifiers(request.Modifiers, modifiers);

            case "Teste Contra a Morte":
                return request.Modifiers.Length == 0;

            case "Ataque":
                if (!TryFindAttack(sheetData, request.Name, out var attack))
                    return false;
                var attackBonus = GetNumber(attack, "attackBonus");
                modifiers = SingleIfNonZero("Bônus de ataque", attackBonus);
                return MatchModifiers(request.Modifiers, modifiers);

            case "Dano":
                if (!TryFindAttack(sheetData, request.Name, out attack) ||
                    !TryResolveFormula(request, GetString(attack, "damage"), out modifiers))
                    return false;
                return true;

            case "Recurso":
                return TryFindNamedFormula(sheetData, "resources", request.Name, "roll", request, out modifiers);

            case "Magia":
                return TryFindSpellFormula(sheetData, request, out modifiers);

            default:
                return request.Modifiers.Length == 0 && modifiers.Length == 0;
        }
    }

    private static bool TryFindNamedFormula(JsonElement data, string collectionName, string requestName,
        string formulaProperty, CampaignRollDetails request, out CampaignRollModifier[] modifiers)
    {
        modifiers = [];
        var name = RemovePrefix(requestName, collectionName == "resources" ? "Recurso: " : string.Empty);
        if (string.IsNullOrWhiteSpace(name) ||
            !TryGetArrayProperty(data, collectionName, out var items))
            return false;
        foreach (var item in items.EnumerateArray())
        {
            if (string.Equals(GetString(item, "name"), name, StringComparison.OrdinalIgnoreCase))
                return TryResolveFormula(request, GetString(item, formulaProperty), out modifiers);
        }
        return false;
    }

    private static bool TryFindSpellFormula(JsonElement data, CampaignRollDetails request,
        out CampaignRollModifier[] modifiers)
    {
        modifiers = [];
        if (!TryGetObjectProperty(data, "spells", out var spells))
            return false;
        var spellName = RemovePrefix(request.Name, "Magia: ");
        var formulas = new List<string?>();
        if (TryGetArrayProperty(spells, "cantrips", out var cantrips))
            formulas.AddRange(cantrips.EnumerateArray()
                .Where(spell => string.Equals(GetString(spell, "name"), spellName, StringComparison.OrdinalIgnoreCase))
                .Select(spell => GetString(spell, "roll")));
        if (TryGetArrayProperty(spells, "levels", out var levels))
        {
            foreach (var level in levels.EnumerateArray())
            {
                if (!TryGetArrayProperty(level, "spells", out var levelSpells))
                    continue;
                formulas.AddRange(levelSpells.EnumerateArray()
                    .Where(spell => string.Equals(GetString(spell, "name"), spellName, StringComparison.OrdinalIgnoreCase))
                    .Select(spell => GetString(spell, "damageDice") ?? GetString(spell, "roll")));
            }
        }
        foreach (var formula in formulas)
        {
            if (TryResolveFormula(request, formula, out modifiers))
                return true;
        }
        return false;
    }

    private static bool TryResolveFormula(CampaignRollDetails request, string? formula,
        out CampaignRollModifier[] modifiers)
    {
        modifiers = [];
        if (string.IsNullOrWhiteSpace(formula))
            return request.Modifiers.Length == 0;
        var match = System.Text.RegularExpressions.Regex.Match(formula.Trim(),
            @"^(?<count>\d*)d(?<sides>\d+)(?:\s*(?<sign>[+-])\s*(?<bonus>\d+))?$",
            System.Text.RegularExpressions.RegexOptions.IgnoreCase |
            System.Text.RegularExpressions.RegexOptions.CultureInvariant);
        if (!match.Success ||
            !int.TryParse(match.Groups["count"].Value is { Length: > 0 } countText ? countText : "1",
                out var count) ||
            !int.TryParse(match.Groups["sides"].Value, out var sides))
            return false;

        var expectedExpression = $"{count}d{sides}";
        var advantageExpression = count == 1 && sides == 20 &&
                                  request.Mode is "advantage" or "disadvantage"
            ? "2d20"
            : expectedExpression;
        if (!string.Equals(request.DiceExpression, advantageExpression, StringComparison.OrdinalIgnoreCase))
            return false;

        if (match.Groups["bonus"].Success)
        {
            var bonus = int.Parse(match.Groups["bonus"].Value, CultureInfo.InvariantCulture);
            if (match.Groups["sign"].Value == "-")
                bonus = -bonus;
            modifiers = SingleIfNonZero("Modificador da fórmula", bonus);
        }
        return MatchModifiers(request.Modifiers, modifiers);
    }

    private static bool TryFindAttack(JsonElement data, string name, out JsonElement attack)
    {
        attack = default;
        var attackName = RemovePrefix(name, name.StartsWith("Dano:", StringComparison.OrdinalIgnoreCase)
            ? "Dano: "
            : "Ataque: ");
        if (string.IsNullOrWhiteSpace(attackName) || !TryGetArrayProperty(data, "attacks", out var attacks))
            return false;
        var matches = attacks.EnumerateArray()
            .Where(item => string.Equals(GetString(item, "name"), attackName, StringComparison.OrdinalIgnoreCase))
            .Take(2).ToArray();
        if (matches.Length != 1)
            return false;
        attack = matches[0];
        return true;
    }

    private static bool TryResolveHitDice(JsonElement data, string expression)
    {
        if (!TryGetObjectProperty(data, "hp", out var hp))
            return false;

        var match = System.Text.RegularExpressions.Regex.Match(expression,
            @"^(?<count>\d{1,2})d(?<sides>\d{1,2})$",
            System.Text.RegularExpressions.RegexOptions.IgnoreCase |
            System.Text.RegularExpressions.RegexOptions.CultureInvariant);
        if (!match.Success ||
            !int.TryParse(match.Groups["count"].Value, out var count) ||
            !int.TryParse(match.Groups["sides"].Value, out var sides))
            return false;

        var hitDiceType = GetString(hp, "hitDiceType") ?? "d8";
        var hitDiceMatch = System.Text.RegularExpressions.Regex.Match(hitDiceType,
            @"^d(?<sides>4|6|8|10|12)$",
            System.Text.RegularExpressions.RegexOptions.IgnoreCase |
            System.Text.RegularExpressions.RegexOptions.CultureInvariant);
        var available = GetNumber(hp, "hitDice", 0);
        return hitDiceMatch.Success &&
               int.TryParse(hitDiceMatch.Groups["sides"].Value, out var expectedSides) &&
               sides == expectedSides &&
               count == 1 &&
               Math.Clamp(available, 0, 20) >= 1;
    }

    private static int? GetOverride(JsonElement data, string key) =>
        TryGetObjectProperty(data, "overrides", out var overrides) &&
        TryGetObjectProperty(overrides, key, out var value)
            ? GetNumber(value, "value", null)
            : null;

    private static bool HasLegacyOverride(JsonElement data, string key)
    {
        if (data.ValueKind != JsonValueKind.Object || !data.TryGetProperty(key, out var value))
            return false;
        return value.ValueKind switch
        {
            JsonValueKind.String => !string.IsNullOrWhiteSpace(value.GetString()),
            JsonValueKind.Number => value.TryGetInt32(out var number) && number != 0,
            _ => false
        };
    }

    private static bool TryGetAttributeModifier(JsonElement data, string key, out int modifier)
    {
        modifier = 0;
        if (!TryGetObjectProperty(data, "attributes", out var attributes) ||
            !TryGetObjectProperty(attributes, key, out var attribute))
            return false;
        var baseValue = GetNumber(attribute, "value", 10);
        var permanent = GetNumber(attribute, "permanentBonus");
        var temporary = GetNumber(attribute, "temporaryBonus");
        var effective = GetOverride(data, $"attribute.{key}") ?? baseValue + permanent + temporary;
        modifier = (int)Math.Floor((Math.Clamp(effective, 1, 30) - 10) / 2d);
        return true;
    }

    private static bool TryGetProficiency(JsonElement data, out int proficiency)
    {
        proficiency = 2;
        var level = TryGetObjectProperty(data, "header", out var header)
            ? GetNumber(header, "level", 1)
            : 1;
        var computed = 2 + (Math.Clamp((int)level, 1, 20) - 1) / 4;
        var overrideValue = GetOverride(data, "proficiencyBonus");
        if (overrideValue is null)
        {
            if (HasLegacyOverride(data, "proficiencyBonus"))
                overrideValue = GetNumber(data, "proficiencyBonus", null);
        }
        proficiency = overrideValue is null ? computed : (int)overrideValue.Value;
        return true;
    }

    private static bool TryAttributeKey(string? value, out string key)
    {
        key = value?.Trim().ToLowerInvariant() ?? string.Empty;
        if (AttributeKeys.Contains(key, StringComparer.Ordinal))
            return true;
        key = value?.Trim().ToLowerInvariant() switch
        {
            "força" => "strength",
            "destreza" => "dexterity",
            "constituição" => "constitution",
            "inteligência" => "intelligence",
            "sabedoria" => "wisdom",
            "carisma" => "charisma",
            _ => string.Empty
        };
        return key.Length > 0;
    }

    private static string DefaultSkillAttribute(string name) => name switch
    {
        "Acrobacia" or "Furtividade" or "Prestidigitação" => "dexterity",
        "Arcanismo" or "História" or "Investigação" or "Natureza" or "Religião" => "intelligence",
        "Atletismo" => "strength",
        "Atuação" or "Enganação" or "Intimidação" or "Persuasão" => "charisma",
        "Intuição" or "Lidar com animais" or "Medicina" or "Percepção" or "Sobrevivência" => "wisdom",
        _ => string.Empty
    };

    private static CampaignRollModifier[] SingleIfNonZero(string label, int value) =>
        value == 0 ? [] : [new CampaignRollModifier(label, value)];

    private static CampaignRollModifier[] AppendIfNonZero(CampaignRollModifier[] source, string label, int value) =>
        value == 0 ? source : [.. source, new CampaignRollModifier(label, value)];

    private static bool MatchModifiers(CampaignRollModifier[] supplied, CampaignRollModifier[] trusted) =>
        supplied.Length == trusted.Length &&
        supplied.OrderBy(x => x.Label, StringComparer.Ordinal).ThenBy(x => x.Value)
            .SequenceEqual(trusted.OrderBy(x => x.Label, StringComparer.Ordinal).ThenBy(x => x.Value));

    private static string RemovePrefix(string value, string prefix) =>
        string.IsNullOrEmpty(prefix) || !value.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)
            ? value
            : value[prefix.Length..].Trim();

    private static bool TryGetObject(JsonElement value, out JsonElement result)
    {
        result = value;
        return value.ValueKind == JsonValueKind.Object;
    }

    private static bool TryGetObjectProperty(JsonElement value, string name, out JsonElement result)
    {
        result = default;
        return value.ValueKind == JsonValueKind.Object && value.TryGetProperty(name, out result) &&
               result.ValueKind == JsonValueKind.Object;
    }

    private static bool TryGetArrayProperty(JsonElement value, string name, out JsonElement result)
    {
        result = default;
        return value.ValueKind == JsonValueKind.Object && value.TryGetProperty(name, out result) &&
               result.ValueKind == JsonValueKind.Array;
    }

    private static string? GetString(JsonElement value, string name) =>
        value.ValueKind == JsonValueKind.Object && value.TryGetProperty(name, out var property) &&
        property.ValueKind == JsonValueKind.String
            ? property.GetString()
            : null;

    private static int GetNumber(JsonElement value, string name, int fallback = 0) =>
        GetNumber(value, name, (int?)fallback) ?? fallback;

    private static int? GetNumber(JsonElement value, string name, int? fallback)
    {
        if (value.ValueKind != JsonValueKind.Object || !value.TryGetProperty(name, out var property))
            return fallback;
        if (property.ValueKind == JsonValueKind.Number && property.TryGetInt32(out var number))
            return number;
        if (property.ValueKind == JsonValueKind.String &&
            int.TryParse(property.GetString(), NumberStyles.Integer, CultureInfo.InvariantCulture, out number))
            return number;
        return fallback;
    }

    private static int? GetNumber(JsonElement value, string objectName, string propertyName, int? fallback)
    {
        return TryGetObjectProperty(value, objectName, out var nested)
            ? GetNumber(nested, propertyName, fallback)
            : fallback;
    }

    private static bool GetBoolean(JsonElement value, string name) =>
        value.ValueKind == JsonValueKind.Object && value.TryGetProperty(name, out var property) &&
        property.ValueKind == JsonValueKind.True;
}
