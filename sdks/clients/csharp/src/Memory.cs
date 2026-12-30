using System.Runtime.CompilerServices;
using System.Text.Json;
using Nexgile.Runtime.Shapes;

namespace Nexgile.Runtime;

/// <summary>Something worth knowing in the next case, as <see cref="Memory.PutAsync"/> takes it.</summary>
public sealed record Remembered
{
    /// <summary>Whom it is about, with one name and its value: <c>new { customer = "cus-1001" }</c>, <c>new { person = "kim@example.com" }</c>, <c>new { @case = "R-1" }</c> or <c>new { area = true }</c>. An area can name others.</summary>
    public required object Owner { get; init; }

    /// <summary>person, preference, decision, date, product, process, agreement, contact, problem, or a kind of the area.</summary>
    public required string Kind { get; init; }
    public required string Text { get; init; }

    /// <summary>What your program has for it. The same key of the same source is the same entry.</summary>
    public required string Key { get; init; }

    /// <summary>Where your program has it from, such as <c>CRM</c>. People see it.</summary>
    public required string Source { get; init; }

    /// <summary>Since when it is so. Without it: now.</summary>
    public DateTimeOffset? At { get; init; }

    /// <summary>Until when it holds.</summary>
    public DateTimeOffset? Until { get; init; }
}

/// <summary>What agents remember about a customer, a person, a case or the area. A program adds to it, finds, changes and deletes, with an access key of the kind "Program for the memory" (docs/agents/memory.md).</summary>
public sealed class Memory
{
    /// <summary>So many entries go in one request.</summary>
    private const int Most = 100;
    private readonly Area _area;

    internal Memory(Area area) => _area = area;

    public override string ToString() => $"Memory(of {_area})";

    /// <summary>
    /// Adds an entry. The same key of the same source is the same entry: sent again it changes nothing, and with another text it has its next version. <c>Is</c> of
    /// the answer says what became of it: <c>kept</c>, <c>changed</c>, <c>known</c>, <c>waits</c> for a person, or <c>refused</c>, with <c>Why</c> and a <c>Message</c>.
    /// </summary>
    public async Task<MemoryResult> PutAsync(Remembered entry, CancellationToken cancellationToken = default) => (await PutAllAsync([entry], cancellationToken).ConfigureAwait(false))[0];

    /// <summary>Many entries, and what became of each in the same order. When it fails in between, send all of them again: what is there already stays as it is.</summary>
    public async Task<IReadOnlyList<MemoryResult>> PutAllAsync(IEnumerable<Remembered> entries, CancellationToken cancellationToken = default)
    {
        var results = new List<MemoryResult>();
        foreach (var some in entries.Chunk(Most))
        {
            var body = new { entries = some.Select(one => Given(new() { ["owner"] = one.Owner, ["kind"] = one.Kind, ["text"] = one.Text, ["key"] = one.Key, ["source"] = one.Source, ["at"] = one.At, ["until"] = one.Until })) };
            // each has a key of its own, so the whole request may go twice
            var headers = new Dictionary<string, string> { ["Idempotency-Key"] = Guid.NewGuid().ToString() };
            results.AddRange((await _area.AskAsync<MemoryResults>("memory_entries.put", null, new Time(null, cancellationToken), body, headers).ConfigureAwait(false)).Entries);
        }
        return results;
    }

    /// <summary>What this key may read, what was written last first: <c>EntriesAsync(new { customer = "cus-1001" }, source: "CRM")</c>. <c>new { customer = true }</c> is every customer.</summary>
    public async IAsyncEnumerable<MemoryEntry> EntriesAsync(object? owner = null, string? kind = null, string? source = null, string? key = null, string? from = null, [EnumeratorCancellation] CancellationToken cancellationToken = default)
    {
        for (string? after = null; ;)
        {
            var page = await _area.AskAsync<MemoryPage>("memory_entries.list", new(About(owner)) { ["kind"] = kind, ["source"] = source, ["key"] = key, ["from"] = from, ["after"] = after }, new Time(null, cancellationToken)).ConfigureAwait(false);
            foreach (var one in page.Entries) yield return one;
            if ((after = page.Next) is null) yield break;
        }
    }

    /// <summary>The entries that say this, in the same words or in others, the best one first.</summary>
    public Task<MemoryFound> FindAsync(string search, object? owner = null, int? limit = null, string? from = null, CancellationToken cancellationToken = default) =>
        _area.AskAsync<MemoryFound>("memory_entries.find", new(About(owner)) { ["search"] = search, ["limit"] = limit, ["from"] = from }, new Time(null, cancellationToken));

    private static Dictionary<string, object?> About(object? owner)
    {
        var all = owner is null ? [] : Json.Of(owner).EnumerateObject().ToList();
        if (all.Count > 1) throw new ArgumentException("An owner has one name and its value, such as new { customer = \"cus-1001\" }.", nameof(owner));
        return all.Count == 0 ? [] : new() { ["ownerKind"] = all[0].Name, ["owner"] = all[0].Value.ValueKind == JsonValueKind.True ? null : all[0].Value.ToString() };
    }

    private static Dictionary<string, object> Given(Dictionary<string, object?> all) => all.Where(one => one.Value is not null).ToDictionary(one => one.Key, one => one.Value!);

    /// <summary>An entry with all its versions.</summary>
    public Task<MemoryHistory> GetAsync(string id, CancellationToken cancellationToken = default) => _area.AskAsync<MemoryHistory>("memory_entries.get", new() { ["entry"] = id }, new Time(null, cancellationToken));

    /// <summary>Changes the version of an entry that was read. What is left out stays as it is. <see cref="RefusedException"/> with the reason <c>changed</c> when somebody was faster.</summary>
    public Task<MemoryResult> ChangeAsync(string id, long version, string? text = null, string? kind = null, DateTimeOffset? at = null, CancellationToken cancellationToken = default) =>
        _area.AskAsync<MemoryResult>("memory_entries.change", new() { ["entry"] = id }, new Time(null, cancellationToken), Given(new() { ["version"] = version, ["text"] = text, ["kind"] = kind, ["at"] = at }));

    /// <summary>Deletes an entry with all its versions. Its key is free again.</summary>
    public Task DeleteAsync(string id, CancellationToken cancellationToken = default) => _area.AskAsync<JsonElement>("memory_entries.delete", new() { ["entry"] = id }, new Time(null, cancellationToken));
}
