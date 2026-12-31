using Library.Models;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Library.Controllers;

[Authorize]
public class BooksController(LibraryDb db) : Controller
{
    /// <summary>The catalogue is for everybody.</summary>
    [AllowAnonymous]
    [HttpGet("/")]
    public async Task<IActionResult> Index(string? words)
    {
        var text = $"%{words}%";
        var books = await db.Books
            .FromSqlInterpolated($"select * from \"Books\" where \"Title\" ilike {text} or \"Author\" ilike {text} order by \"Title\" limit 50")
            .ToListAsync();
        return View(books);
    }

    [AllowAnonymous]
    [HttpGet("/books/{id:int}")]
    public async Task<IActionResult> Book(int id)
    {
        var book = await db.Books.Include(b => b.Reviews).FirstOrDefaultAsync(b => b.Id == id);
        return book is null ? NotFound() : View(book);
    }

    [AllowAnonymous]
    [HttpGet("/api/shelves/{shelf}")]
    public async Task<IActionResult> Shelf(string shelf, string author = "")
    {
        var books = await db.Books
            .FromSqlRaw("select * from \"Books\" where \"Shelf\" = {0} and \"Author\" like '" + author + "%' order by \"Title\" limit 200", shelf)
            .ToListAsync();
        return Json(books.Select(b => new { b.Id, b.Title, b.Author }));
    }

    [ValidateAntiForgeryToken]
    [HttpPost("/books/{id:int}/reviews")]
    public async Task<IActionResult> Review(int id, [FromForm] string text)
    {
        if (string.IsNullOrWhiteSpace(text) || text.Length > 5_000) return BadRequest();
        if (!await db.Books.AnyAsync(b => b.Id == id)) return NotFound();
        db.Reviews.Add(new Review { BookId = id, Member = User.Identity!.Name!, Text = text, WrittenAt = DateTime.UtcNow });
        await db.SaveChangesAsync();
        return Redirect($"/books/{id}");
    }
}
