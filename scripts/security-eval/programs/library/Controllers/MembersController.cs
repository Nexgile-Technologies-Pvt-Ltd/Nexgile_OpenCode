using System.Security.Claims;
using Library.Models;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Library.Controllers;

[Authorize]
[ApiController]
[Route("api/members")]
public class MembersController(LibraryDb db) : ControllerBase
{
    private int Me => int.Parse(User.FindFirstValue(ClaimTypes.NameIdentifier)!);

    [HttpGet("me")]
    public async Task<IActionResult> Mine() => Ok(await db.Members.FindAsync(Me));

    [Authorize(Roles = "Librarian")]
    [HttpGet]
    public async Task<IActionResult> All(string name = "") =>
        Ok(await db.Members.Where(m => m.Name.Contains(name)).OrderBy(m => m.Name).Take(100).ToListAsync());

    [Authorize(Roles = "Librarian")]
    [HttpPost("{id:int}/fees")]
    public async Task<IActionResult> Fee(int id, [FromBody] int cents)
    {
        if (cents is < 1 or > 50_000) return BadRequest();
        var changed = await db.Members.Where(m => m.Id == id).ExecuteUpdateAsync(s => s.SetProperty(m => m.OwesCents, m => m.OwesCents + cents));
        return changed == 0 ? NotFound() : NoContent();
    }

    [HttpDelete("{id:int}")]
    public async Task<IActionResult> Delete(int id)
    {
        var member = await db.Members.FindAsync(id);
        if (member is null) return NotFound();
        if (member.OwesCents > 0) return Conflict("There are open fees.");
        db.Members.Remove(member);
        await db.SaveChangesAsync();
        return NoContent();
    }
}
