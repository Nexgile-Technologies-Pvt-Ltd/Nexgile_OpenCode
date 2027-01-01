using System.Text.Json;
using Library.Models;
using Library.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Newtonsoft.Json;

namespace Library.Controllers;

public class ReadingList
{
    public string Name { get; set; } = "";
    public List<object> Entries { get; set; } = [];
}

public record Wish(string Isbn, string Reason);

/// <summary>Lists that members take from one device to another.</summary>
[Authorize]
public class ListsController(LibraryDb db, InterLibraryLoans loans) : Controller
{
    private static readonly JsonSerializerSettings Settings = new() { TypeNameHandling = TypeNameHandling.All };

    [HttpGet("/api/lists/export")]
    public IActionResult Export(string name, int[] books)
    {
        var list = new ReadingList { Name = name, Entries = [.. db.Books.Where(b => books.Contains(b.Id))] };
        return Content(JsonConvert.SerializeObject(list, Settings), "application/json");
    }

    [HttpPost("/api/lists/import")]
    public async Task<IActionResult> Import()
    {
        using var reader = new StreamReader(Request.Body);
        var list = JsonConvert.DeserializeObject<ReadingList>(await reader.ReadToEndAsync(), Settings);
        return list is null ? BadRequest() : Ok(new { list.Name, list.Entries.Count });
    }

    [HttpPost("/api/wishes")]
    public async Task<IActionResult> Wishes()
    {
        var wishes = await System.Text.Json.JsonSerializer.DeserializeAsync<List<Wish>>(Request.Body, new JsonSerializerOptions(JsonSerializerDefaults.Web));
        if (wishes is null || wishes.Count > 20 || wishes.Any(w => !Covers.IsIsbn(w.Isbn))) return BadRequest();
        var found = new Dictionary<string, string>();
        foreach (var wish in wishes) found[wish.Isbn] = await loans.Where(wish.Isbn);
        return Ok(found);
    }
}
