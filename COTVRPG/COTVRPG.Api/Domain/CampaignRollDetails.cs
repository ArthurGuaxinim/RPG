using System.Text.RegularExpressions;
using System.Security.Cryptography;

namespace COTVRPG.Api.Domain;

public sealed record CampaignRollModifier(string Label, int Value);

public sealed record CampaignRollDetails(
    string Name,
    string RollType,
    string DiceExpression,
    int[] Rolls,
    int[] AlternateRolls,
    CampaignRollModifier[] Modifiers,
    int Total,
    string Mode,
    int[]? DiscardedRolls = null,
    string? Formula = null,
    int? NaturalRoll = null,
    bool Natural1 = false,
    bool Natural20 = false,
    string? Attribute = null,
    int? ProficiencyBonus = null,
    Guid? CharacterSheetId = null)
{
    public bool TryGenerateServerRoll(CampaignRollModifier[] trustedModifiers,
        out CampaignRollDetails result)
    {
        result = this;
        if (string.IsNullOrWhiteSpace(Name) || Name.Length > 160 ||
            string.IsNullOrWhiteSpace(RollType) || RollType.Length > 40 ||
            string.IsNullOrWhiteSpace(Mode) ||
            Mode is not ("normal" or "advantage" or "disadvantage") ||
            Modifiers is null || Modifiers.Length > 8 ||
            trustedModifiers is null || trustedModifiers.Length > 8 ||
            trustedModifiers.Any(modifier => modifier is null ||
                string.IsNullOrWhiteSpace(modifier.Label) || modifier.Label.Length > 80 ||
                modifier.Value is < -1000 or > 1000))
            return false;

        var match = Regex.Match(DiceExpression ?? string.Empty, @"^(?<count>\d{1,3})d(?<sides>\d{1,6})$",
            RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
        if (!match.Success ||
            !int.TryParse(match.Groups["count"].Value, out var count) || count is < 1 or > 100 ||
            !int.TryParse(match.Groups["sides"].Value, out var sides) || sides is < 2 or > 100_000)
            return false;

        if (!IsExpressionAllowed(RollType, count, sides, Mode))
            return false;

        var useD20Mode = sides == 20 && Mode != "normal";
        if (useD20Mode && count > 2)
            return false;

        var rolledCount = useD20Mode ? 2 : count;
        var rolled = Enumerable.Range(0, rolledCount)
            .Select(_ => RandomNumberGenerator.GetInt32(sides) + 1)
            .ToArray();
        int[] selectedRolls;
        int[] discardedRolls;
        if (useD20Mode)
        {
            var selectedIndex = Mode == "advantage"
                ? Array.IndexOf(rolled, rolled.Max())
                : Array.IndexOf(rolled, rolled.Min());
            selectedRolls = [rolled[selectedIndex]];
            discardedRolls = rolled.Where((_, index) => index != selectedIndex).ToArray();
        }
        else
        {
            selectedRolls = rolled;
            discardedRolls = [];
        }

        var modifiers = trustedModifiers.ToArray();
        var modifierTotal = modifiers.Sum(modifier => modifier.Value);
        var total = selectedRolls.Sum() + modifierTotal;
        int? naturalRoll = sides == 20 && selectedRolls.Length == 1 ? selectedRolls[0] : null;
        var expression = $"{rolledCount}d{sides}";
        var modifierSuffix = modifierTotal == 0 ? string.Empty : modifierTotal > 0 ? $"+{modifierTotal}" : modifierTotal.ToString();
        result = new CampaignRollDetails(Name.Trim(), RollType.Trim(), expression,
            selectedRolls, discardedRolls, modifiers, total,
            useD20Mode ? Mode : "normal", discardedRolls,
            $"{expression}{modifierSuffix}", naturalRoll, naturalRoll == 1, naturalRoll == 20,
            Attribute, ProficiencyBonus, CharacterSheetId);
        return true;
    }

    private static bool IsExpressionAllowed(string rollType, int count, int sides, string mode) =>
        rollType switch
        {
            "Atributo" or "Perícia" or "Salvaguarda" or "Iniciativa" or "Ataque" =>
                count == 1 && sides == 20,
            "Teste Contra a Morte" =>
                count == 1 && sides == 20 && mode == "normal",
            "Dados de Vida" =>
                mode == "normal" && count == 1 && sides is 4 or 6 or 8 or 10 or 12,
            _ => true
        };

    public bool IsValid()
    {
        if (string.IsNullOrWhiteSpace(Name) || Name.Length > 160 ||
            string.IsNullOrWhiteSpace(RollType) || RollType.Length > 40 ||
            string.IsNullOrWhiteSpace(DiceExpression) || DiceExpression.Length > 40 ||
            !Regex.IsMatch(DiceExpression, @"^\d{0,3}d\d{1,6}(?:[+-]\d{1,7})?$", RegexOptions.IgnoreCase) ||
            string.IsNullOrWhiteSpace(Mode) || Mode.Length > 24 ||
            Rolls is null || Rolls.Length is < 1 or > 100 ||
            AlternateRolls is null || AlternateRolls.Length > 100 ||
            Modifiers is null || Modifiers.Length > 8 ||
            DiscardedRolls is not null && DiscardedRolls.Length > 100 ||
            Formula is not null && Formula.Length > 80 ||
            Attribute is not null && Attribute.Length > 80)
            return false;

        if (Rolls.Any(value => value is < 1 or > 100_000) ||
            AlternateRolls.Any(value => value is < 1 or > 100_000) ||
            DiscardedRolls?.Any(value => value is < 1 or > 100_000) == true ||
            Modifiers.Any(modifier => modifier is null ||
                string.IsNullOrWhiteSpace(modifier.Label) || modifier.Label.Length > 80 ||
                modifier.Value is < -1_000_000 or > 1_000_000))
            return false;

        return Rolls.Sum() + Modifiers.Sum(modifier => modifier.Value) == Total;
    }
}
