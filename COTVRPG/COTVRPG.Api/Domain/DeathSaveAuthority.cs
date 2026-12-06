using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace COTVRPG.Api.Domain;

public sealed record DeathSaveApplication(
    string DataJson,
    int Successes,
    int Failures,
    string State,
    int CurrentHp,
    string Consequence);

public static class DeathSaveAuthority
{
    private static readonly string[] ProtectedFields =
        ["deathSuccesses", "deathFailures", "deathState"];

    public static bool TryApplyServerRoll(string dataJson, int naturalRoll,
        out DeathSaveApplication application)
    {
        application = null!;
        if (naturalRoll is < 1 or > 20)
            return false;

        var data = JsonNode.Parse(dataJson) as JsonObject;
        var hp = data?["hp"] as JsonObject;
        if (hp is null ||
            !TryReadInt(hp["current"], out var currentHp) ||
            !TryReadInt(hp["max"], out var maxHp) || maxHp < 1 ||
            !TryReadInt(hp["deathSuccesses"], out var successes, 0) ||
            !TryReadInt(hp["deathFailures"], out var failures, 0) ||
            hp["deathState"] is not null && ReadString(hp["deathState"]) is null)
            return false;

        var state = ReadString(hp["deathState"]) ?? "active";
        if (successes is < 0 or > 3 || failures is < 0 or > 3 ||
            state != "active" || successes == 3 || failures == 3)
            return false;

        var consequence = string.Empty;
        if (naturalRoll == 20)
        {
            successes = 0;
            failures = 0;
            state = "active";
            currentHp = Math.Min(maxHp, Math.Max(0, currentHp) + 1);
            hp["current"] = WriteLike(hp["current"], currentHp);
            consequence = "Natural 20: recupera 1 PV e limpa os marcadores.";
        }
        else if (naturalRoll == 1)
        {
            failures = Math.Min(3, failures + 2);
            state = failures == 3 ? "dead" : "active";
            consequence = state == "dead"
                ? "Natural 1: duas falhas — personagem morreu."
                : "Natural 1: contabiliza duas falhas.";
        }
        else if (naturalRoll >= 10)
        {
            successes = Math.Min(3, successes + 1);
            state = successes == 3 ? "stabilized" : "active";
            consequence = state == "stabilized"
                ? "Personagem estabilizado após três sucessos."
                : "Sucesso no Teste Contra a Morte.";
        }
        else
        {
            failures = Math.Min(3, failures + 1);
            state = failures == 3 ? "dead" : "active";
            consequence = state == "dead"
                ? "Personagem morreu após três falhas."
                : "Falha no Teste Contra a Morte.";
        }

        hp["deathSuccesses"] = successes;
        hp["deathFailures"] = failures;
        hp["deathState"] = state;
        application = new DeathSaveApplication(data!.ToJsonString(), successes, failures, state, currentHp, consequence);
        return true;
    }

    public static bool TryPreservePlayerState(string existingDataJson, JsonObject submittedData,
        out JsonObject preservedData)
    {
        preservedData = null!;
        var existingData = JsonNode.Parse(existingDataJson) as JsonObject;
        if (existingData is null)
            return false;
        var existingHp = existingData?["hp"] as JsonObject;
        if (existingHp is null)
        {
            if (existingData?["hp"] is not null)
                return false;
            if (submittedData["hp"] is JsonObject newHp &&
                (!TryReadInt(newHp["deathSuccesses"], out var newSuccesses, 0) || newSuccesses != 0 ||
                 !TryReadInt(newHp["deathFailures"], out var newFailures, 0) || newFailures != 0 ||
                 newHp["deathState"] is not null && ReadString(newHp["deathState"]) is not "active"))
                return false;
            preservedData = (JsonObject)submittedData.DeepClone();
            return true;
        }

        var nextData = (JsonObject)submittedData.DeepClone();
        if (!nextData.TryGetPropertyValue("hp", out var submittedHpNode))
        {
            nextData["hp"] = existingHp.DeepClone();
        }
        else if (submittedHpNode is not JsonObject)
            return false;
        var submittedHp = (JsonObject)nextData["hp"]!;

        foreach (var field in ProtectedFields)
        {
            var oldValue = existingHp[field];
            var hasSubmitted = submittedHp.TryGetPropertyValue(field, out var submittedValue);
            int? defaultValue = field switch
            {
                "deathSuccesses" or "deathFailures" => 0,
                _ => null
            };
            if (hasSubmitted && !Equivalent(field, oldValue, submittedValue, defaultValue))
                return false;
            CopyOrRemove(submittedHp, field, oldValue);
        }

        if (TryReadInt(existingHp["current"], out var existingCurrent) && existingCurrent <= 0)
        {
            if (submittedHp.TryGetPropertyValue("current", out var submittedCurrent))
            {
                if (!TryReadInt(submittedCurrent, out var nextCurrent) || nextCurrent > 0)
                    return false;
            }
            if (existingHp.TryGetPropertyValue("current", out var currentValue))
                CopyOrRemove(submittedHp, "current", currentValue);
        }

        preservedData = nextData;
        return true;
    }

    private static bool Equivalent(string field, JsonNode? current, JsonNode? submitted, int? defaultValue)
    {
        if (JsonNode.DeepEquals(current, submitted))
            return true;
        if (current is null && defaultValue is int defaultNumber &&
            TryReadInt(submitted, out var submittedNumber))
            return submittedNumber == defaultNumber;
        if (field == "deathState" && current is null)
            return ReadString(submitted) is null or "active";
        return false;
    }

    private static void CopyOrRemove(JsonObject target, string field, JsonNode? value)
    {
        if (value is null)
            target.Remove(field);
        else
            target[field] = value.DeepClone();
    }

    private static JsonNode WriteLike(JsonNode? existing, int value) =>
        existing is JsonValue jsonValue && jsonValue.TryGetValue<string>(out _)
            ? JsonValue.Create(value.ToString(CultureInfo.InvariantCulture))!
            : JsonValue.Create(value)!;

    private static string? ReadString(JsonNode? node) =>
        node is JsonValue value && value.TryGetValue<string>(out var text) ? text : null;

    private static bool TryReadInt(JsonNode? node, out int result, int? fallback = null)
    {
        result = fallback ?? 0;
        if (node is null)
            return fallback is not null;
        if (node is not JsonValue value)
            return false;
        if (value.TryGetValue<int>(out result))
            return true;
        if (value.TryGetValue<string>(out var text) &&
            int.TryParse(text, NumberStyles.Integer, CultureInfo.InvariantCulture, out result))
            return true;
        return false;
    }
}
