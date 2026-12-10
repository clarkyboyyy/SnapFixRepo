
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using AppBackend.Model;
using AppBackend.Data;
using AppBackend.Services;

namespace AppBackend.Controllers
{
    [ApiController]
    [Route("api/[controller]")]
    public class TicketsController : ControllerBase
    {
        private readonly AppDbContext _context;
        private readonly NotificationHub _hub;

        public TicketsController(AppDbContext context, NotificationHub hub)
        {
            _context = context;
            _hub = hub;
        }

        // GET: api/tickets[?email=name@example.com]
        // Dito yun pre kaya nalalagay yung report sa lahat ng account
        // Walang nag fifilter
        [HttpGet]
        public async Task<IActionResult> GetAllTickets([FromQuery] string? email)
        {
            var query = _context.Tickets.AsQueryable();

            if (!string.IsNullOrWhiteSpace(email))
            {
                var owner = email.Trim().ToLowerInvariant();
                query = query.Where(ticket =>
                    ticket.UserEmail != null &&
                    ticket.UserEmail.ToLower() == owner);
            }

            var tickets = await query
                .OrderByDescending(ticket => ticket.DateSubmitted)
                .ToListAsync();
            return Ok(tickets);
        }

        // GET: api/tickets/SF-1793252633763
        [HttpGet("{id}")]
        public async Task<IActionResult> GetTicket(string id)
        {
            var ticket = await _context.Tickets.FindAsync(id);
            return ticket == null ? NotFound() : Ok(ticket);
        }

        // POST: api/tickets
        [HttpPost]
        public async Task<IActionResult> CreateTicket([FromBody] Ticket newTicket)
        {
            try
            {
                if (newTicket == null)
                {
                    return BadRequest("Invalid ticket data.");
                }

                var description = newTicket.Description?.Trim() ?? string.Empty;
                if (description.Length == 0)
                {
                    return BadRequest("Description is required.");
                }
                if (description.Length > 150)
                {
                    return BadRequest("Description must not exceed 150 characters.");
                }
                newTicket.Description = description;

                newTicket.Status = NormalizeStatus(newTicket.Status);
                newTicket.Progress = newTicket.Status == TicketStatus.Resolved
                    ? 100
                    : Math.Clamp(newTicket.Progress, 0, 100);
                newTicket.UserEmail = string.IsNullOrWhiteSpace(newTicket.UserEmail)
                    ? null
                    : newTicket.UserEmail.Trim().ToLowerInvariant();

                if (!IsValidCoordinates(newTicket.Latitude, newTicket.Longitude))
                {
                    return BadRequest(
                        "Latitude must be between -90 and 90 and longitude between -180 and 180.");
                }

                _context.Tickets.Add(newTicket);
                await _context.SaveChangesAsync();

                // Push the new report to every open admin page immediately.
                await _hub.SendToAdminsAsync(new
                {
                    type = "ticket.created",
                    ticket = newTicket,
                });

                return Ok(newTicket);
            }
            catch (Exception ex)
            {
                var error = ex.InnerException?.Message ?? ex.Message;
                Console.WriteLine($"DB Error: {error}");

                return StatusCode(500, error);
            }
        }

        // PUT: api/tickets/SF-1793252633763
        // The admin dashboard calls this whenever it saves a review, so the
        // same row the mobile app reads is the one that changes.
        [HttpPut("{id}")]
        public async Task<IActionResult> UpdateTicket(
            string id,
            [FromBody] UpdateTicketRequest request)
        {
            var ticket = await _context.Tickets.FindAsync(id);
            if (ticket == null)
            {
                return NotFound(new { error = $"Ticket {id} was not found." });
            }

            var previousStatus = ticket.Status;
            var previousProgress = ticket.Progress;
            var previousDepartment = ticket.AssignedDepartment;

            var status = NormalizeStatus(request.Status ?? ticket.Status);
            var progress = Math.Clamp(request.Progress ?? ticket.Progress, 0, 100);
            if (status == TicketStatus.Resolved)
            {
                progress = 100;
            }

            ticket.Status = status;
            ticket.Progress = progress;

            if (request.Priority != null)
            {
                ticket.Priority = request.Priority;
            }

            if (request.AssignedDepartment != null)
            {
                ticket.AssignedDepartment = request.AssignedDepartment;
            }

            if (request.AdminNotes != null)
            {
                ticket.AdminNotes = request.AdminNotes;
            }

            var note = request.Note?.Trim();
            var changed =
                previousStatus != ticket.Status ||
                previousProgress != ticket.Progress ||
                previousDepartment != ticket.AssignedDepartment;

            TicketUpdate? audit = null;
            if (changed || !string.IsNullOrEmpty(note))
            {
                audit = new TicketUpdate
                {
                    TicketId = id,
                    Status = ticket.Status,
                    Progress = ticket.Progress,
                    Note = string.IsNullOrEmpty(note) ? null : note,
                    CreatedAt = DateTime.UtcNow,
                };
                _context.TicketUpdates.Add(audit);
            }

            await _context.SaveChangesAsync();

            // Push the new audit row to that resident's open app immediately.
            if (audit != null)
            {
                await _hub.SendToCitizenAsync(ticket.UserEmail, new
                {
                    type = "ticket.updated",
                    ticketId = ticket.Id,
                    updateId = audit.Id,
                    status = ticket.Status,
                    progress = ticket.Progress,
                    note = audit.Note,
                    createdAt = audit.CreatedAt,
                });
            }

            return Ok(ticket);
        }

        // PUT: api/tickets/SF-1793252633763/location
        // Stores the GPS coordinates the resident's phone captured for this
        // report, so the crew can see exactly where the issue is.
        [HttpPut("{id}/location")]
        public async Task<IActionResult> UpdateTicketLocation(
            string id,
            [FromBody] UpdateLocationRequest request)
        {
            if (request.Latitude == null || request.Longitude == null ||
                !IsValidCoordinates(request.Latitude, request.Longitude))
            {
                return BadRequest(
                    "Send both latitude (-90..90) and longitude (-180..180).");
            }

            var ticket = await _context.Tickets.FindAsync(id);
            if (ticket == null)
            {
                return NotFound(new { error = $"Ticket {id} was not found." });
            }

            ticket.Latitude = request.Latitude;
            ticket.Longitude = request.Longitude;

            await _context.SaveChangesAsync();
            return Ok(ticket);
        }

        // GET: api/tickets/SF-1793252633763/updates
        [HttpGet("{id}/updates")]
        public async Task<IActionResult> GetUpdates(string id)
        {
            var updates = await _context.TicketUpdates
                .Where(update => update.TicketId == id)
                .OrderByDescending(update => update.CreatedAt)
                .ToListAsync();

            return Ok(updates);
        }

        private static string NormalizeStatus(string? value)
        {
            return TicketStatus.Normalize(value);
        }

        private static bool IsValidCoordinates(double? latitude, double? longitude)
        {
            var latitudeOk = latitude is null or >= -90 and <= 90;
            var longitudeOk = longitude is null or >= -180 and <= 180;
            return latitudeOk && longitudeOk;
        }
    }
}
