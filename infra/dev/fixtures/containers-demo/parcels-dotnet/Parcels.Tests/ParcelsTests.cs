using Npgsql;
using Testcontainers.PostgreSql;
using Xunit;

namespace Acme.Parcels.Tests;

public sealed class ParcelsTests : IAsyncLifetime
{
    private readonly PostgreSqlContainer database = new PostgreSqlBuilder("postgres:17-alpine").Build();
    private NpgsqlDataSource db = null!;
    private Parcels parcels = null!;

    public async ValueTask InitializeAsync()
    {
        await database.StartAsync();
        db = NpgsqlDataSource.Create(database.GetConnectionString());
        parcels = new Parcels(db);
        await parcels.SetUpAsync();
    }

    public async ValueTask DisposeAsync()
    {
        if (db is not null) await db.DisposeAsync();
        await database.DisposeAsync();
    }

    [Fact]
    public async Task AParcelWaitsUntilItIsSentAndIsSentOnce()
    {
        await parcels.AddAsync("A-1", "Lund");
        await parcels.AddAsync("A-2", "LUND");
        Assert.Equal(["A-1", "A-2"], await parcels.WaitingForAsync("lund"));
        Assert.True(await parcels.SendAsync("A-1"));
        Assert.False(await parcels.SendAsync("A-1"));
        Assert.Equal(["A-2"], await parcels.WaitingForAsync("Lund"));
    }

    [Fact]
    public async Task TwoParcelsNeverHaveTheSameCode()
    {
        await parcels.AddAsync("B-1", "Porto");
        var refused = await Assert.ThrowsAsync<PostgresException>(() => parcels.AddAsync("B-1", "Oslo"));
        Assert.Equal(PostgresErrorCodes.UniqueViolation, refused.SqlState);
    }
}
