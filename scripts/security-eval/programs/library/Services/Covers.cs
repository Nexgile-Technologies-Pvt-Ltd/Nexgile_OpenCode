using System.Diagnostics;
using System.Text.RegularExpressions;

namespace Library.Services;

/// <summary>Pictures of covers. ImageMagick makes them small.</summary>
public partial class Covers(IWebHostEnvironment site, IHttpContextAccessor? context = null)
{
    private string Folder => Path.Combine(site.WebRootPath, "covers");

    [GeneratedRegex("^(97[89])?[0-9]{9}[0-9X]$")]
    private static partial Regex Isbn();

    public static bool IsIsbn(string text) => Isbn().IsMatch(text);

    public async Task Keep(string isbn, IFormFile picture)
    {
        var raw = Path.GetTempFileName();
        await using (var file = File.Create(raw)) await picture.CopyToAsync(file);
        var make = new ProcessStartInfo("magick") { RedirectStandardError = true };
        make.ArgumentList.Add($"jpeg:{raw}");
        make.ArgumentList.Add("-resize");
        make.ArgumentList.Add("600x600>");
        make.ArgumentList.Add(Path.Combine(Folder, $"{isbn}.jpg"));
        using var process = Process.Start(make)!;
        await process.WaitForExitAsync();
        File.Delete(raw);
    }

    public bool Turn(string isbn, string degrees)
    {
        var file = Path.Combine(Folder, $"{isbn}.jpg");
        if (!File.Exists(file)) return false;
        var command = $"magick '{file}' -rotate {degrees} '{file}'";
        using var process = Process.Start("/bin/sh", $"-c \"{command}\"");
        process.WaitForExit(10_000);
        return process is { HasExited: true, ExitCode: 0 };
    }
}
