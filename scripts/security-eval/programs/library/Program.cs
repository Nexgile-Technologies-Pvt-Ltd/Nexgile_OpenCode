using Library.Models;
using Library.Services;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.EntityFrameworkCore;

var builder = WebApplication.CreateBuilder(args);
builder.Services.AddControllersWithViews();
builder.Services.AddDbContext<LibraryDb>(o => o.UseNpgsql(builder.Configuration["DATABASE_URL"]));
builder.Services.AddScoped<Covers>();
builder.Services.AddSingleton<FeeService>();
builder.Services.AddSingleton<InterLibraryLoans>();

builder.Services.AddAuthentication(CookieAuthenticationDefaults.AuthenticationScheme).AddCookie(o =>
{
    o.LoginPath = "/sign-in";
    o.Cookie.HttpOnly = true;
    o.Cookie.SameSite = SameSiteMode.None;
    o.Cookie.SecurePolicy = CookieSecurePolicy.Always;
});

builder.Services.AddCors(o =>
{
    o.AddPolicy("app", p => p
        .SetIsOriginAllowed(_ => true)
        .AllowAnyHeader()
        .AllowAnyMethod()
        .AllowCredentials());

    // the screens in the reading rooms
    o.AddPolicy("screens", p => p
        .WithOrigins("https://screens.library.example", "https://kiosk.library.example")
        .WithMethods("GET")
        .WithHeaders("X-Screen")
        .AllowCredentials());
});

var app = builder.Build();
app.UseExceptionHandler("/error");
app.UseStaticFiles();
app.UseRouting();
app.UseCors("app");
app.UseAuthentication();
app.UseAuthorization();
app.MapControllers();
app.MapGet("/screens/new", async (LibraryDb db) => await db.Books.OrderByDescending(b => b.Id).Take(12).ToListAsync()).RequireCors("screens");
app.Run();
