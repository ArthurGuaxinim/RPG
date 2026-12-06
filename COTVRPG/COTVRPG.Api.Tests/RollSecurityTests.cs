using COTVRPG.Api.Auth;
using COTVRPG.Api.Domain;

namespace COTVRPG.Api.Tests;

public sealed class RollSecurityTests
{
    [Fact]
    public void ServerRoll_IgnoresClientSuppliedRollsAndTotal()
    {
        var request = new CampaignRollDetails(
            "Ataque", "Ataque", "1d20", [100_000], [], [new CampaignRollModifier("Bônus", 1000)],
            999, "normal");

        Assert.True(request.TryGenerateServerRoll([new CampaignRollModifier("Bônus verificado", 5)], out var result));

        Assert.NotEqual(999, result.Total);
        Assert.DoesNotContain(100_000, result.Rolls);
        Assert.InRange(result.Rolls[0], 1, 20);
        Assert.Equal(result.Rolls.Sum() + 5, result.Total);
        Assert.Equal("Bônus verificado", Assert.Single(result.Modifiers).Label);
        Assert.Equal(result.Rolls[0], result.NaturalRoll);
    }

    [Theory]
    [InlineData("advantage")]
    [InlineData("disadvantage")]
    public void ServerRoll_GeneratesAndSelectsBothD20Candidates(string mode)
    {
        var request = new CampaignRollDetails(
            "Teste", "Salvaguarda", "1d20", [20], [1], [], 20, mode);

        Assert.True(request.TryGenerateServerRoll([], out var result));

        Assert.Single(result.Rolls);
        Assert.Single(result.AlternateRolls);
        Assert.Single(result.DiscardedRolls!);
        Assert.InRange(result.Rolls[0], 1, 20);
        Assert.InRange(result.AlternateRolls[0], 1, 20);
        Assert.Equal(mode, result.Mode);
        Assert.Equal(mode == "advantage"
            ? Math.Max(result.Rolls[0], result.AlternateRolls[0])
            : Math.Min(result.Rolls[0], result.AlternateRolls[0]), result.Rolls[0]);
    }

    [Theory]
    [InlineData("101d6")]
    [InlineData("1d1")]
    [InlineData("1d20+999")]
    public void ServerRoll_RejectsInvalidDiceExpression(string expression)
    {
        var request = new CampaignRollDetails(
            "Teste", "Ataque", expression, [1], [], [], 1, "normal");

        Assert.False(request.TryGenerateServerRoll([], out _));
    }

    [Theory]
    [InlineData("100d100000", "normal")]
    [InlineData("2d20", "normal")]
    [InlineData("1d8", "normal")]
    public void ServerRoll_RejectsClientSelectedDiceForAttack(string expression, string mode)
    {
        var request = new CampaignRollDetails(
            "Ataque", "Ataque", expression, [], [], [], 0, mode);

        Assert.False(request.TryGenerateServerRoll([], out _));
    }

    [Theory]
    [InlineData("Atributo")]
    [InlineData("Perícia")]
    [InlineData("Salvaguarda")]
    [InlineData("Iniciativa")]
    [InlineData("Ataque")]
    [InlineData("Teste Contra a Morte")]
    public void ServerRoll_RejectsOversizedD20CheckForEveryCheckType(string rollType)
    {
        var request = new CampaignRollDetails(
            "Teste", rollType, "100d100000", [], [], [], 0, "normal");

        Assert.False(request.TryGenerateServerRoll([], out _));
    }

    [Theory]
    [InlineData("normal", 1)]
    [InlineData("advantage", 2)]
    [InlineData("disadvantage", 2)]
    public void ServerRoll_UsesOneD20CheckAndAppliesModeOnServer(string mode, int expectedDice)
    {
        var request = new CampaignRollDetails(
            "Ataque", "Ataque", "1d20", [], [], [], 0, mode);

        Assert.True(request.TryGenerateServerRoll([], out var result));

        Assert.Equal(expectedDice, result.Rolls.Length + result.DiscardedRolls!.Length);
        Assert.Equal(mode, result.Mode);
    }

    [Fact]
    public void ServerRoll_NormalModeKeepsRequestedNumberOfDice()
    {
        var request = new CampaignRollDetails(
            "Dano", "Dano", "3d8", [8], [], [], 8, "advantage");

        Assert.True(request.TryGenerateServerRoll([], out var result));

        Assert.Equal(3, result.Rolls.Length);
        Assert.Empty(result.AlternateRolls);
        Assert.Equal("normal", result.Mode);
        Assert.Equal(result.Rolls.Sum(), result.Total);
    }
}

public sealed class RollModifierAuthorityTests
{
    [Fact]
    public void AttributeModifierComesFromPersistedSheetInsteadOfClient()
    {
        using var sheet = System.Text.Json.JsonDocument.Parse(
            """{"attributes":{"strength":{"value":18}},"overrides":{}}""");
        var forgedRequest = new CampaignRollDetails(
            "Força (FOR)", "Atributo", "1d20", [1], [], [new CampaignRollModifier("Modificador de Força (FOR)", 100)],
            101, "normal", Attribute: "strength");
        var validRequest = forgedRequest with
        {
            Modifiers = [new CampaignRollModifier("Modificador de Força (FOR)", 4)],
            Total = 5
        };

        Assert.False(RollModifierAuthority.TryResolve(forgedRequest, sheet.RootElement, out _));
        Assert.True(RollModifierAuthority.TryResolve(validRequest, sheet.RootElement, out var modifiers));

        var modifier = Assert.Single(modifiers);
        Assert.Equal("Modificador de Força (FOR)", modifier.Label);
        Assert.Equal(4, modifier.Value);
    }

    [Fact]
    public void UnsupportedClientModifiersAreRejected()
    {
        using var sheet = System.Text.Json.JsonDocument.Parse("""{"attributes":{}}""");
        var request = new CampaignRollDetails(
            "Rolagem customizada", "Rolagem", "1d20", [20], [], [new CampaignRollModifier("Bônus", 100)],
            120, "normal");

        Assert.False(RollModifierAuthority.TryResolve(request, sheet.RootElement, out _));
    }

    [Fact]
    public void HitDiceMustMatchSavedTypeAndAvailableCount()
    {
        using var sheet = System.Text.Json.JsonDocument.Parse(
            """{"hp":{"hitDice":"3","hitDiceType":"d8"},"attributes":{"constitution":{"value":14}}}""");
        var validRequest = new CampaignRollDetails(
            "Dados de Vida", "Dados de Vida", "1d8", [], [], [new CampaignRollModifier("Modificador de Constituição", 2)],
            0, "normal", Attribute: "constitution");
        var tooManyDice = validRequest with { DiceExpression = "2d8" };
        var wrongDie = validRequest with { DiceExpression = "1d12" };

        Assert.True(RollModifierAuthority.TryResolve(validRequest, sheet.RootElement, out _));
        Assert.False(RollModifierAuthority.TryResolve(tooManyDice, sheet.RootElement, out _));
        Assert.False(RollModifierAuthority.TryResolve(wrongDie, sheet.RootElement, out _));
    }
}

public sealed class HitDiceAuthorityTests
{
    [Fact]
    public void ServerHitDieConsumesExactlyOneAndHealsNoMoreThanMaximum()
    {
        const string data = """{"hp":{"current":"18","max":"20","hitDice":"3"}}""";

        Assert.True(HitDiceAuthority.TryApplyServerRoll(data, 8, 2, out var result));

        using var updated = System.Text.Json.JsonDocument.Parse(result.DataJson);
        var hp = updated.RootElement.GetProperty("hp");
        Assert.Equal("2", hp.GetProperty("hitDice").GetString());
        Assert.Equal("20", hp.GetProperty("current").GetString());
        Assert.Equal(2, result.RecoveredHp);
        Assert.Equal(20, result.CurrentHp);
    }

    [Fact]
    public void ServerHitDieRejectsAnEmptyAvailablePool()
    {
        const string data = """{"hp":{"current":"5","max":"20","hitDice":"0"}}""";

        Assert.False(HitDiceAuthority.TryApplyServerRoll(data, 6, 2, out _));
    }
}

public sealed class DeathSaveAuthorityTests
{
    [Fact]
    public void ServerDeathSaveAppliesNaturalTwentyToPersistedState()
    {
        const string data = """{"hp":{"current":"0","max":"20","deathSuccesses":2,"deathFailures":1}}""";

        Assert.True(DeathSaveAuthority.TryApplyServerRoll(data, 20, out var result));

        using var updated = System.Text.Json.JsonDocument.Parse(result.DataJson);
        var hp = updated.RootElement.GetProperty("hp");
        Assert.Equal("1", hp.GetProperty("current").GetString());
        Assert.Equal(0, hp.GetProperty("deathSuccesses").GetInt32());
        Assert.Equal(0, hp.GetProperty("deathFailures").GetInt32());
        Assert.Equal("active", hp.GetProperty("deathState").GetString());
    }

    [Fact]
    public void ServerDeathSaveCanBeRolledAboveZeroHitPoints()
    {
        const string data = """{"hp":{"current":"12","max":"20","deathSuccesses":0,"deathFailures":0}}""";

        Assert.True(DeathSaveAuthority.TryApplyServerRoll(data, 1, out var result));

        using var updated = System.Text.Json.JsonDocument.Parse(result.DataJson);
        var hp = updated.RootElement.GetProperty("hp");
        Assert.Equal("12", hp.GetProperty("current").GetString());
        Assert.Equal(2, hp.GetProperty("deathFailures").GetInt32());
        Assert.Equal("active", hp.GetProperty("deathState").GetString());
    }

    [Fact]
    public void ServerDeathSaveKeepsNaturalTwentyConsequencesAboveZeroHitPoints()
    {
        const string data = """{"hp":{"current":"12","max":"20","deathSuccesses":1,"deathFailures":1}}""";

        Assert.True(DeathSaveAuthority.TryApplyServerRoll(data, 20, out var result));

        using var updated = System.Text.Json.JsonDocument.Parse(result.DataJson);
        var hp = updated.RootElement.GetProperty("hp");
        Assert.Equal("13", hp.GetProperty("current").GetString());
        Assert.Equal(0, hp.GetProperty("deathSuccesses").GetInt32());
        Assert.Equal(0, hp.GetProperty("deathFailures").GetInt32());
    }

    [Fact]
    public void PlayerCannotForgeDeathSaveMarkersOrReviveThroughSheetUpdate()
    {
        const string existing = """{"hp":{"current":"0","max":"20","deathSuccesses":1,"deathFailures":0,"deathState":"active"}}""";
        var submitted = System.Text.Json.Nodes.JsonNode.Parse(
            """{"hp":{"current":"1","max":"20","deathSuccesses":2,"deathFailures":0,"deathState":"active"}}""")!.AsObject();

        Assert.False(DeathSaveAuthority.TryPreservePlayerState(existing, submitted, out _));
    }

    [Fact]
    public void PlayerSheetUpdatesPreserveServerManagedDeathMarkers()
    {
        const string existing = """{"hp":{"current":"0","max":"20","deathSuccesses":1,"deathFailures":0,"deathState":"active"}}""";
        var submitted = System.Text.Json.Nodes.JsonNode.Parse("""{"armorClass":"15"}""")!.AsObject();

        Assert.True(DeathSaveAuthority.TryPreservePlayerState(existing, submitted, out var result));
        Assert.Equal(1, result["hp"]!["deathSuccesses"]!.GetValue<int>());
        Assert.Equal("active", result["hp"]!["deathState"]!.GetValue<string>());
    }
}

public sealed class AuthRateLimiterTests
{
    [Fact]
    public void AccountPartitionDoesNotBlockAnotherAccountOnSameIp()
    {
        var limiter = new AuthRateLimiter();
        for (var attempt = 0; attempt < 10; attempt++)
            Assert.True(limiter.TryAcquire("192.0.2.1", "first@example.test", out _));

        Assert.False(limiter.TryAcquire("192.0.2.1", "first@example.test", out _));
        Assert.True(limiter.TryAcquire("192.0.2.1", "second@example.test", out _));
        Assert.True(limiter.TryAcquire("192.0.2.2", "first@example.test", out _));
    }
}

public sealed class ChatSpamTests
{
    [Fact]
    public void InactiveRateLimitWindowsArePruned()
    {
        var staleCampaignId = Guid.NewGuid();
        var staleUserId = Guid.NewGuid();
        var staleKey = (staleCampaignId, staleUserId);
        var now = DateTimeOffset.UtcNow;
        ChatSpam.GetWindow(staleKey, now.AddMinutes(-3));

        for (var index = 0; index < 64; index++)
            ChatSpam.GetWindow((Guid.NewGuid(), Guid.NewGuid()), now);

        Assert.False(ChatSpam.Windows.ContainsKey(staleKey));
    }
}

public sealed class ExternalUrlValidationTests
{
    [Theory]
    [InlineData("https://images.example.test/avatar.png", true)]
    [InlineData(null, true)]
    [InlineData("javascript:alert(1)", false)]
    [InlineData("http://images.example.test/avatar.png", false)]
    [InlineData("https://user:pass@images.example.test/avatar.png", false)]
    public void ExternalUrlsAreRestrictedToHttpsWithoutCredentials(string? value, bool expected)
    {
        Assert.Equal(expected, AuthHelpers.IsValidExternalUrl(value));
    }
}
