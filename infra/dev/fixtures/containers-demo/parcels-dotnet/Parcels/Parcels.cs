using Npgsql;

namespace Acme.Parcels;

/// <summary>Parcels and where they go.</summary>
public sealed class Parcels(NpgsqlDataSource db)
{
    public async Task SetUpAsync()
    {
        await using var command = db.CreateCommand("CREATE TABLE parcels (code text PRIMARY KEY, town text NOT NULL, sent_at timestamptz)");
        await command.ExecuteNonQueryAsync();
    }

    public async Task AddAsync(string code, string town)
    {
        await using var command = db.CreateCommand("INSERT INTO parcels (code, town) VALUES ($1, $2)");
        command.Parameters.AddWithValue(code);
        command.Parameters.AddWithValue(town);
        await command.ExecuteNonQueryAsync();
    }

    /// <summary>Says whether the parcel was sent now: false when it is unknown or on its way already.</summary>
    public async Task<bool> SendAsync(string code)
    {
        await using var command = db.CreateCommand("UPDATE parcels SET sent_at = now() WHERE code = $1 AND sent_at IS NULL");
        command.Parameters.AddWithValue(code);
        return await command.ExecuteNonQueryAsync() == 1;
    }

    /// <summary>The codes that wait to be sent to a town, however it is spelled.</summary>
    public async Task<List<string>> WaitingForAsync(string town)
    {
        await using var command = db.CreateCommand("SELECT code FROM parcels WHERE lower(town) = lower($1) AND sent_at IS NULL ORDER BY code");
        command.Parameters.AddWithValue(town);
        await using var rows = await command.ExecuteReaderAsync();
        var codes = new List<string>();
        while (await rows.ReadAsync()) codes.Add(rows.GetString(0));
        return codes;
    }
}
