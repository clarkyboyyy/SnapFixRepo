using System.Globalization;
using System.Text.Json;
using Microsoft.AspNetCore.Mvc;

namespace AppBackend.Controllers
{
    [ApiController]
    [Route("api/[controller]")]
    public class LocationsController : ControllerBase
    {
        // Shared across requests so the connection pool is reused.
        private static readonly HttpClient Http = new()
        {
            Timeout = TimeSpan.FromSeconds(10),
        };

        // GET: api/locations/search?q=ayala
        // Autocomplete for the report form's Location field.
        [HttpGet("search")]
        public async Task<IActionResult> Search(
            [FromQuery] string? q,
            [FromQuery] int limit = 6)
        {
            var query = q?.Trim();
            if (string.IsNullOrWhiteSpace(query) || query.Length < 2)
            {
                return Ok(Array.Empty<object>());
            }

            if (limit is < 1 or > 10)
            {
                limit = 6;
            }

            // SnapFix reports are barangay-scoped in the Philippines, so bias
            // the results to PH places to match what residents expect.
            var url =
                "https://nominatim.openstreetmap.org/search" +
                "?format=jsonv2&addressdetails=1&countrycodes=ph&accept-language=en" +
                $"&limit={limit}" +
                $"&q={Uri.EscapeDataString(query)}";

            try
            {
                using var request = new HttpRequestMessage(HttpMethod.Get, url);
                // Nominatim rejects anonymous clients, so identify the app.
                request.Headers.UserAgent.ParseAdd("SnapFix/1.0");
                request.Headers.Accept.ParseAdd("application/json");

                using var response = await Http.SendAsync(request);
                if (!response.IsSuccessStatusCode)
                {
                    return StatusCode(502, new { error = "Place search failed." });
                }

                var json = await response.Content.ReadAsStringAsync();
                using var document = JsonDocument.Parse(json);
                if (document.RootElement.ValueKind != JsonValueKind.Array)
                {
                    return Ok(Array.Empty<object>());
                }

                var places = document.RootElement
                    .EnumerateArray()
                    .Select(ToPlace)
                    .Where(place => place != null)
                    .ToArray();

                return Ok(places);
            }
            catch (Exception ex)
            {
                Console.WriteLine($"Place search error: {ex.Message}");
                return StatusCode(502, new { error = "Place search failed." });
            }
        }

        // GET: api/locations/reverse?latitude=14.548783&longitude=121.057449
        // Turns GPS coordinates into a readable address for the report form.
        [HttpGet("reverse")]
        public async Task<IActionResult> Reverse(
            [FromQuery] double latitude,
            [FromQuery] double longitude)
        {
            if (latitude is < -90 or > 90 || longitude is < -180 or > 180)
            {
                return BadRequest(
                    "Latitude must be between -90 and 90 and longitude between -180 and 180.");
            }

            var url =
                "https://nominatim.openstreetmap.org/reverse" +
                "?format=jsonv2&zoom=18&addressdetails=1&accept-language=en" +
                $"&lat={latitude.ToString(CultureInfo.InvariantCulture)}" +
                $"&lon={longitude.ToString(CultureInfo.InvariantCulture)}";

            try
            {
                using var request = new HttpRequestMessage(HttpMethod.Get, url);
                // Nominatim rejects anonymous clients, so identify the app.
                request.Headers.UserAgent.ParseAdd("SnapFix/1.0");
                request.Headers.Accept.ParseAdd("application/json");

                using var response = await Http.SendAsync(request);
                if (!response.IsSuccessStatusCode)
                {
                    return StatusCode(502, new { error = "Location lookup failed." });
                }

                var json = await response.Content.ReadAsStringAsync();
                using var document = JsonDocument.Parse(json);
                var root = document.RootElement;

                var displayName = root.TryGetProperty("display_name", out var name)
                    ? name.GetString()
                    : null;

                return Ok(new
                {
                    name = BuildShortName(root),
                    displayName,
                });
            }
            catch (Exception ex)
            {
                Console.WriteLine($"Geocode error: {ex.Message}");
                return StatusCode(502, new { error = "Location lookup failed." });
            }
        }

        // One autocomplete result: label for the bold line, readable address
        // for the gray line, and coordinates so the report can be pinned.
        private static object? ToPlace(JsonElement item)
        {
            var latitude = ParseDouble(item, "lat");
            var longitude = ParseDouble(item, "lon");
            if (latitude is null || longitude is null)
            {
                return null;
            }

            var displayName = item.TryGetProperty("display_name", out var display)
                ? display.GetString()
                : null;

            var name = item.TryGetProperty("name", out var rawName)
                ? rawName.GetString()
                : null;
            if (string.IsNullOrWhiteSpace(name))
            {
                name = displayName?.Split(',')[0].Trim();
            }

            return new
            {
                name,
                address = BuildShortName(item) ?? displayName,
                latitude,
                longitude,
            };
        }

        private static double? ParseDouble(JsonElement item, string key)
        {
            if (!item.TryGetProperty(key, out var value))
            {
                return null;
            }

            if (value.ValueKind == JsonValueKind.Number &&
                value.TryGetDouble(out var number))
            {
                return number;
            }

            var text = value.ValueKind == JsonValueKind.String
                ? value.GetString()
                : null;
            return double.TryParse(
                text,
                NumberStyles.Float,
                CultureInfo.InvariantCulture,
                out var parsed)
                ? parsed
                : null;
        }

        // Prefers the parts a resident recognises: road, barangay/suburb, city.
        private static string? BuildShortName(JsonElement root)
        {
            if (!root.TryGetProperty("address", out var address))
            {
                return null;
            }

            string? Get(string key) =>
                address.TryGetProperty(key, out var value) ? value.GetString() : null;

            var parts = new[]
            {
                Get("road"),
                Get("neighbourhood") ?? Get("suburb") ?? Get("quarter"),
                Get("village") ?? Get("town") ?? Get("city") ?? Get("municipality"),
                Get("state") ?? Get("province"),
            };

            var cleaned = parts
                .Where(part => !string.IsNullOrWhiteSpace(part))
                .Select(part => part!.Trim())
                .Distinct()
                .ToArray();

            return cleaned.Length == 0 ? null : string.Join(", ", cleaned);
        }
    }
}
