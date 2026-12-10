using System.Collections.Concurrent;
using System.Net.WebSockets;
using System.Text;
using System.Text.Json;

namespace AppBackend.Services;

/// Tracks every open /ws/notifications socket and pushes JSON events to them.
/// The demo API has no real auth, so role/email arrive as query parameters.
public class NotificationHub
{
    private static readonly JsonSerializerOptions JsonOptions =
        new(JsonSerializerDefaults.Web);

    private readonly ConcurrentDictionary<Guid, Client> _clients = new();

    private sealed class Client
    {
        public required WebSocket Socket { get; init; }
        public required string Role { get; init; }
        public string? Email { get; init; }
        public SemaphoreSlim Gate { get; } = new(1, 1);
    }

    public int Count => _clients.Count;

    public int AdminCount => _clients.Values.Count(client => client.Role == "admin");

    public int CitizenCount => _clients.Values.Count(client => client.Role == "citizen");

    public async Task HandleAsync(HttpContext context)
    {
        if (!context.WebSockets.IsWebSocketRequest)
        {
            context.Response.StatusCode = StatusCodes.Status400BadRequest;
            return;
        }

        var role = context.Request.Query["role"].ToString().Trim().ToLowerInvariant();
        if (role != "admin")
        {
            role = "citizen";
        }

        var email = context.Request.Query["email"].ToString().Trim().ToLowerInvariant();
        email = email.Length == 0 ? null : email;

        using var socket = await context.WebSockets.AcceptWebSocketAsync();
        var id = Guid.NewGuid();
        _clients[id] = new Client { Socket = socket, Role = role, Email = email };

        try
        {
            var buffer = new byte[1024];
            while (socket.State == WebSocketState.Open)
            {
                var result = await socket.ReceiveAsync(buffer, CancellationToken.None);
                if (result.MessageType == WebSocketMessageType.Close)
                {
                    await socket.CloseAsync(
                        WebSocketCloseStatus.NormalClosure,
                        "closed",
                        CancellationToken.None);
                    break;
                }
            }
        }
        catch (WebSocketException)
        {
            // Client vanished; cleanup happens below.
        }
        finally
        {
            _clients.TryRemove(id, out _);
        }
    }

    public Task SendToAdminsAsync(object payload) =>
        SendAsync(client => client.Role == "admin", payload);

    public Task BroadcastAsync(object payload) =>
        SendAsync(_ => true, payload);

    public Task SendToCitizenAsync(string? email, object payload)
    {
        if (string.IsNullOrWhiteSpace(email))
        {
            return Task.CompletedTask;
        }

        var owner = email.Trim().ToLowerInvariant();
        return SendAsync(
            client => client.Role == "citizen" && client.Email == owner,
            payload);
    }

    private async Task SendAsync(Func<Client, bool> match, object payload)
    {
        var json = JsonSerializer.Serialize(payload, JsonOptions);
        var bytes = Encoding.UTF8.GetBytes(json);

        foreach (var (id, client) in _clients)
        {
            if (!match(client))
            {
                continue;
            }

            if (client.Socket.State != WebSocketState.Open)
            {
                _clients.TryRemove(id, out _);
                continue;
            }

            await client.Gate.WaitAsync();
            try
            {
                using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(5));
                await client.Socket.SendAsync(
                    bytes,
                    WebSocketMessageType.Text,
                    true,
                    timeout.Token);
            }
            catch (Exception)
            {
                // A dead socket must not block the request that triggered the push.
                _clients.TryRemove(id, out _);
            }
            finally
            {
                client.Gate.Release();
            }
        }
    }
}
