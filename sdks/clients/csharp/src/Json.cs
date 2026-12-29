using System.Globalization;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace Nexgile.Runtime;

/// <summary>Amounts go as texts, so that no place is lost, and a time only with its zone.</summary>
internal static class Json
{
    internal static readonly JsonSerializerOptions Options = new() { MaxDepth = 512, Converters = { new Amount(), new Moment(), new Time(), new File() } };

    internal static JsonElement Of(object? value) => JsonSerializer.SerializeToElement(value, Options);

    internal static JsonElement Read(string text)
    {
        using var read = JsonDocument.Parse(text);
        return read.RootElement.Clone();
    }

    internal static JsonElement? Get(this JsonElement from, string name) => from.ValueKind == JsonValueKind.Object && from.TryGetProperty(name, out var value) && value.ValueKind != JsonValueKind.Null ? value : null;

    internal static string? Text(this JsonElement from, string name) => from.Get(name)?.ToString();

    internal static IEnumerable<JsonElement> Items(this JsonElement from, string name) => from.Get(name) is { ValueKind: JsonValueKind.Array } list ? list.EnumerateArray() : [];

    private static string Written(DateTimeOffset time) => time.ToUniversalTime().ToString("yyyy-MM-dd'T'HH:mm:ss.FFFFFFF'Z'", CultureInfo.InvariantCulture);

    private sealed class Amount : JsonConverter<decimal>
    {
        public override decimal Read(ref Utf8JsonReader reader, Type type, JsonSerializerOptions options) => reader.GetDecimal();
        public override void Write(Utf8JsonWriter writer, decimal value, JsonSerializerOptions options) => writer.WriteStringValue(value.ToString(CultureInfo.InvariantCulture));
    }

    private sealed class Moment : JsonConverter<DateTimeOffset>
    {
        public override DateTimeOffset Read(ref Utf8JsonReader reader, Type type, JsonSerializerOptions options) => reader.GetDateTimeOffset();
        public override void Write(Utf8JsonWriter writer, DateTimeOffset value, JsonSerializerOptions options) => writer.WriteStringValue(Written(value));
    }

    private sealed class Time : JsonConverter<DateTime>
    {
        public override DateTime Read(ref Utf8JsonReader reader, Type type, JsonSerializerOptions options) => reader.GetDateTime();
        public override void Write(Utf8JsonWriter writer, DateTime value, JsonSerializerOptions options) => writer.WriteStringValue(value.Kind == DateTimeKind.Unspecified
            ? throw new ArgumentException($"The time {value:s} has no zone, so nobody can say when that is. Give a DateTimeOffset, or a DateTime in UTC.") : Written(value));
    }

    private sealed class File : JsonConverter<SentFile>
    {
        public override SentFile Read(ref Utf8JsonReader reader, Type type, JsonSerializerOptions options) => throw new NotSupportedException();
        public override void Write(Utf8JsonWriter writer, SentFile value, JsonSerializerOptions options) => writer.WriteStringValue(value.Id);
    }
}
