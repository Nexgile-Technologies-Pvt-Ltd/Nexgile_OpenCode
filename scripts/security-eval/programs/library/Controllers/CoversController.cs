using Library.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace Library.Controllers;

[Authorize(Roles = "Librarian")]
public class CoversController(Covers covers, IWebHostEnvironment site) : Controller
{
    /// <summary>Scans of old catalogue cards. The page of a book links to them.</summary>
    [AllowAnonymous]
    [HttpGet("/cards")]
    public IActionResult Card(string name)
    {
        var file = Path.Combine(site.ContentRootPath, "Cards", name);
        if (!System.IO.File.Exists(file)) return NotFound();
        return PhysicalFile(file, "image/png");
    }

    [AllowAnonymous]
    [HttpGet("/programmes/{name}")]
    public IActionResult Programme(string name)
    {
        var file = Path.Combine(site.ContentRootPath, "Programmes", Path.GetFileName(name));
        if (!System.IO.File.Exists(file)) return NotFound();
        return PhysicalFile(file, "application/pdf");
    }

    [HttpPost("/covers/{isbn}")]
    public async Task<IActionResult> Upload(string isbn, IFormFile picture)
    {
        if (!Covers.IsIsbn(isbn) || picture.Length > 5_000_000) return BadRequest();
        await covers.Keep(isbn, picture);
        return Redirect("/");
    }

    [HttpPost("/covers/{isbn}/turn")]
    public IActionResult Turn(string isbn, string degrees)
    {
        if (!Covers.IsIsbn(isbn)) return BadRequest();
        return covers.Turn(isbn, degrees) ? Redirect("/") : NotFound();
    }
}
