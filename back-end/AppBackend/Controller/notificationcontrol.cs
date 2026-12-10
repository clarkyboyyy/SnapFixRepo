using System.Text.Json;
using AppBackend.Services;
using Microsoft.AspNetCore.Mvc;

/// Realtime notification module.
[Route("api/notifications")]
[ApiController]
public class NotificationController : ControllerBase
{
    private readonly NotificationHub _hub;

    public NotificationController(NotificationHub hub)
    {
        _hub = hub;
    }

    // GET: api/notifications/status
    [HttpGet("status")]
    public IActionResult Status()
    {
        return Ok(new
        {
            connected = _hub.Count,
            admins = _hub.AdminCount,
            citizens = _hub.CitizenCount,
        });
    }

    // POST: api/notifications/broadcast
    [HttpPost("broadcast")]
    public async Task<IActionResult> Broadcast([FromBody] JsonElement payload)
    {
        await _hub.BroadcastAsync(payload);
        return Ok(new { sent = true, connected = _hub.Count });
    }
}
