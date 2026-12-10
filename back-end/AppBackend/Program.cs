
using AppBackend.Data;
using AppBackend.Services;
using Microsoft.EntityFrameworkCore;

var builder = WebApplication.CreateBuilder(args);

// Database connection
builder.Services.AddDbContext<AppDbContext>(options =>
    options.UseNpgsql(
        builder.Configuration.GetConnectionString("DefaultConnection")
    )
);

// CORS configuration for Flutter Web on localhost
builder.Services.AddCors(options =>
{
    options.AddPolicy("AllowFlutterWeb", policy =>
    {
        policy.SetIsOriginAllowed(origin =>
        {
            if (!Uri.TryCreate(origin, UriKind.Absolute, out var uri))
                return false;

            return uri.Scheme == "http" &&
                   (uri.Host == "localhost" ||
                    uri.Host == "127.0.0.1");
        })
        .AllowAnyHeader()
        .AllowAnyMethod();
    });
});

builder.Services.AddControllers();
builder.Services.AddAuthorization();

// Realtime notification channel: one singleton tracks every open WebSocket.
builder.Services.AddSingleton<NotificationHub>();

var app = builder.Build();

app.UseWebSockets();
app.UseCors("AllowFlutterWeb");

app.UseAuthorization();

app.MapControllers();

// WebSocket clients connect here (admin pages and the resident app).
app.Map("/ws/notifications", app.Services.GetRequiredService<NotificationHub>().HandleAsync);

app.Run();
