using System.Globalization;
using System.Text.Json.Nodes;

namespace COTVRPG.Api.Domain;

public sealed record HitDiceApplication(
    string DataJson,
    int Remaining,
    int? CurrentHp,
    int RecoveredHp);

public static class HitDiceAuthority
{
    public static bool TryApplyServerRoll(string dataJson, int dieRoll, int constitutionModifier,
        out HitDiceApplication application)
    {
        application = null!;
        if (dieRoll < 1)
            return false;

        var data = JsonNode.Parse(dataJson) as JsonObject;
        var hp = data?["hp"] as JsonObject;
        if (hp is null ||
            !TryReadInt(hp["hitDice"], out var available) || available < 1)
            return false;

        var remaining = available - 1;
        hp["hitDice"] = WriteLike(hp["hitDice"], remaining);

        int? currentHp = null;
        var recoveredHp = 0;
        if (TryReadInt(hp["current"], out var current) &&
            TryReadInt(hp["max"], out var maximum) && maximum >= 0)
        {
            var boundedCurrent = Math.Clamp(current, 0, maximum);
            recoveredHp = Math.Min(maximum - boundedCurrent, Math.Max(0, dieRoll + constitutionModifier));
            currentHp = boundedCurrent + recoveredHp;
            hp["current"] = WriteLike(hp["current"], currentHp.Value);
        }

        application = new HitDiceApplication(data!.ToJsonString(), remaining, currentHp, recoveredHp);
        return true;
    }

    private static JsonNode WriteLike(JsonNode? existing, int value) =>
        existing is JsonValue jsonValue && jsonValue.TryGetValue<string>(out _)
            ? JsonValue.Create(value.ToString(CultureInfo.InvariantCulture))!
            : JsonValue.Create(value)!;

    private static bool TryReadInt(JsonNode? node, out int result)
    {
        result = 0;
        if (node is not JsonValue value)
            return false;
        if (value.TryGetValue<int>(out result))
            return true;
        return value.TryGetValue<string>(out var text) &&
               int.TryParse(text, NumberStyles.Integer, CultureInfo.InvariantCulture, out result);
    }
}
