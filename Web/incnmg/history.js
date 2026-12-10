
document.addEventListener("DOMContentLoaded", () => {
  const API = "http://localhost:5141/api/tickets";
  const STORAGE_KEY = "snapfixTickets";

  const tbody = document.getElementById("history-table-body");
  const search = document.getElementById("history-search");
  const categoryFilter = document.getElementById("category-filter");
  const resultCount = document.getElementById("history-result-count");
  const dataNote = document.getElementById("history-data-note");
  const modal = document.getElementById("history-modal");
  const confirmDialog = document.getElementById("reopen-confirm");

  let tickets = [];
  let activeStatus = "all";
  let selectedTicket = null;
  let selectedUpdates = [];

  // READ LOCAL STORAGE
  const readSaved = () => {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_KEY)) || {};
    } catch (error) {
      console.warn("Could not read saved ticket cache", error);
      return {};
    }
  };

  // GET FIRST AVAILABLE VALUE
  const first = (...values) =>
    values.find(value =>
      value !== undefined &&
      value !== null &&
      String(value).trim() !== ""
    );

  // DATE HELPERS
  const parseDate = value => {
    if (!value) return null;

    const date = new Date(value);

    return Number.isNaN(date.getTime()) ? null : date;
  };

  const formatDate = value => {
    const date = parseDate(value);

    return date
      ? date.toLocaleDateString("en-US", {
          month: "long",
          day: "numeric",
          year: "numeric"
        })
      : (value || "Date unavailable");
  };

  const formatDateTime = value => {
    const date = parseDate(value);

    return date
      ? date.toLocaleString("en-US", {
          month: "long",
          day: "numeric",
          year: "numeric",
          hour: "numeric",
          minute: "2-digit"
        })
      : "Date unavailable";
  };

  // NORMALIZE STATUS
  const normalizeStatus = value => {
    const status = String(value || "submitted")
      .trim()
      .toLowerCase()
      .replace(/[_-]/g, " ")
      .replace(/\s+/g, " ");

    if (["resolved", "closed", "completed", "done"].includes(status))
      return "resolved";

    if (["rejected", "declined", "denied"].includes(status))
      return "rejected";

    if (["cancelled", "canceled"].includes(status))
      return "cancelled";

    if (["ongoing", "in progress", "inprogress", "assigned", "working"].includes(status))
      return "in progress";

    return "submitted";
  };

  // NORMALIZE TICKET DATA
  const normalizeTicket = (raw, fallbackId = "") => {
    const submittedAt = first(
      raw.dateSubmitted,
      raw.DateSubmitted,
      raw.date_submitted,
      raw.createdAt,
      raw.created_at,
      raw.date
    );

    const closedAt = first(
      raw.dateResolved,
      raw.DateResolved,
      raw.resolvedAt,
      raw.resolved_at,
      raw.closedAt,
      raw.closed_at,
      raw.updatedAt,
      raw.updated_at
    );

    return {
      ...raw,

      id: String(first(
        raw.id,
        raw.Id,
        raw.ticketId,
        raw.TicketId,
        fallbackId
      )),

      title: first(
        raw.title,
        raw.Title,
        raw.issue,
        "Untitled request"
      ),

      description: first(
        raw.description,
        raw.Description,
        "No description provided."
      ),

      category: first(
        raw.category,
        raw.Category,
        "Others"
      ),

      location: first(
        raw.location,
        raw.Location,
        "Unknown"
      ),

      status: normalizeStatus(
        first(raw.status, raw.Status)
      ),

      submittedAt,
      closedAt,

      department: first(
        raw.assignedDepartment,
        raw.assigned_department,
        raw.department,
        raw.Department,
        ""
      ),

      reporter: first(
        raw.userEmail,
        raw.user_email,
        raw.reporterEmail,
        raw.reporter_email,
        "Not available"
      ),

      notes: first(
        raw.adminNotes,
        raw.admin_notes,
        raw.notes,
        raw.resolutionNotes,
        raw.resolution_notes,
        ""
      ),

      photoUrl: first(
        raw.photoUrl,
        raw.photo_url,
        raw.photoPath,
        raw.photo_path,
        ""
      )
    };
  };

  // MERGE API DATA WITH LOCAL STORAGE
  const loadMergedTickets = apiTickets => {
    const map = new Map();

    apiTickets.forEach(raw => {
      const ticket = normalizeTicket(raw);

      if (ticket.id) {
        map.set(ticket.id, ticket);
      }
    });

    Object.entries(readSaved()).forEach(([id, raw]) => {
      const saved = normalizeTicket(raw, id);

      if (!saved.id) return;

      map.set(saved.id, {
        ...(map.get(saved.id) || {}),
        ...saved,
        id: saved.id
      });
    });

    return [...map.values()];
  };

  const isHistory = ticket =>
    ["resolved", "rejected", "cancelled"].includes(ticket.status);

  const closureDate = ticket =>
    first(
      ticket.closedAt,
      ticket.dateClosed,
      ticket.date_closed,
      ticket.completedAt,
      ticket.completed_at,
      ""
    );

  // ESCAPE HTML
  const escapeHtml = value =>
    String(value ?? "").replace(/[&<>"']/g, char => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    }[char]));

  // SEARCH AND FILTER
  const visibleTickets = () => {
    const tokens = search.value
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);

    return tickets.filter(ticket => {
      if (!isHistory(ticket)) return false;

      if (
        activeStatus !== "all" &&
        ticket.status !== activeStatus
      ) return false;

      if (
        categoryFilter.value !== "all" &&
        ticket.category.toLowerCase() !== categoryFilter.value
      ) return false;

      const searchable = [
        ticket.id,
        ticket.title,
        ticket.description,
        ticket.category,
        ticket.location,
        ticket.department || "Unassigned",
        ticket.reporter,
        ticket.status,
        formatDate(ticket.submittedAt),
        formatDate(closureDate(ticket))
      ].join(" ").toLowerCase();

      return tokens.every(token => searchable.includes(token));
    });
  };

  // UPDATE KPI CARDS
  const updateSummary = () => {
    const history = tickets.filter(isHistory);

    const resolved = history.filter(
      ticket => ticket.status === "resolved"
    );

    const rejected = history.filter(
      ticket => ticket.status === "rejected"
    ).length;

    const cancelled = history.filter(
      ticket => ticket.status === "cancelled"
    ).length;

    document.getElementById("kpi-resolved").textContent =
      resolved.length;

    document.getElementById("kpi-closed").textContent =
      rejected + cancelled;

    const durations = resolved.map(ticket => {
      const start = parseDate(ticket.submittedAt);
      const end = parseDate(closureDate(ticket));

      return start && end && end >= start
        ? (end - start) / 86400000
        : null;
    }).filter(value => value !== null);

    const average = durations.length
      ? durations.reduce((sum, value) => sum + value, 0) / durations.length
      : null;

    document.getElementById("kpi-average").textContent =
      average === null ? "—" : `${average.toFixed(1)} Days`;

    document.getElementById("count-all").textContent =
      history.length;

    document.getElementById("count-resolved").textContent =
      resolved.length;

    document.getElementById("count-rejected").textContent =
      rejected;

    document.getElementById("count-cancelled").textContent =
      cancelled;
  };

  // ISSUE CATEGORIES (matches the report form options)
  const ISSUE_CATEGORIES = [
    "Street Lighting",
    "Waste Management",
    "Roads & Infrastructure",
    "Waterways & Drainage",
    "Public Safety",
    "Parks & Greenery",
    "Others"
  ];

  // CATEGORY DROPDOWN
  const renderCategories = () => {
    const current = categoryFilter.value;

    const categories = [
      ...new Set([
        ...ISSUE_CATEGORIES,
        ...tickets.map(ticket => ticket.category)
      ])
    ];

    categoryFilter.innerHTML =
      '<option value="all">All categories</option>' +
      categories.map(category =>
        `<option value="${escapeHtml(category.toLowerCase())}">
          ${escapeHtml(category)}
        </option>`
      ).join("");

    if (
      [...categoryFilter.options].some(
        option => option.value === current
      )
    ) {
      categoryFilter.value = current;
    }
  };

  // RENDER HISTORY TABLE
  const render = () => {
    const rows = visibleTickets();

    tbody.replaceChildren();

    if (!rows.length) {
      const row = document.createElement("tr");
      const cell = document.createElement("td");

      cell.colSpan = 8;
      cell.className = "history-empty";

      cell.textContent = tickets.some(isHistory)
        ? "No tickets match your search or filters."
        : "No resolved, rejected, or cancelled tickets found.";

      row.appendChild(cell);
      tbody.appendChild(row);

    } else {
      rows.forEach(ticket => {
        const row = document.createElement("tr");

        const id = document.createElement("td");
        id.textContent = `#${ticket.id}`;

        const issue = document.createElement("td");
        issue.className = "history-issue";

        const title = document.createElement("strong");
        title.textContent = ticket.title;

        const description = document.createElement("span");
        description.className = "table-subtext";
        description.textContent = ticket.description;

        issue.append(title, description);

        const category = document.createElement("td");
        const tag = document.createElement("span");

        tag.className = "category-tag";
        tag.textContent = ticket.category;

        category.appendChild(tag);

        const location = document.createElement("td");
        location.textContent = ticket.location;

        const assigned = document.createElement("td");
        assigned.textContent = ticket.department || "Unassigned";

        const date = document.createElement("td");
        date.textContent = formatDate(closureDate(ticket));

        const status = document.createElement("td");
        const badge = document.createElement("span");

        badge.className = `status-badge ${ticket.status}`;

        badge.textContent =
          ticket.status[0].toUpperCase() +
          ticket.status.slice(1);

        status.appendChild(badge);

        const action = document.createElement("td");
        const button = document.createElement("button");

        button.type = "button";
        button.className = "history-view-button";
        button.textContent = "View Details";

        button.addEventListener("click", () => {
          openDetails(ticket);
        });

        action.appendChild(button);

        row.append(
          id,
          issue,
          category,
          location,
          assigned,
          date,
          status,
          action
        );

        tbody.appendChild(row);
      });
    }

    const total = tickets.filter(isHistory).length;

    resultCount.textContent =
      `Showing ${rows.length} of ${total} archived ticket(s)`;
  };

  // MODAL FIELD
  const addField = (label, value) =>
    `<div class="detail-field">
      <label>${escapeHtml(label)}</label>
      <div>${escapeHtml(value || "Not available")}</div>
    </div>`;

  // OPEN TICKET DETAILS
  const openDetails = async ticket => {
    selectedTicket = ticket;
    selectedUpdates = [];

    try {
      const response = await fetch(
        `${API}/${encodeURIComponent(ticket.id)}/updates`
      );

      if (response.ok) {
        selectedUpdates = await response.json();
      }
    } catch (error) {
      console.info("Ticket audit updates are unavailable", error);
    }

    const updates = Array.isArray(selectedUpdates)
      ? selectedUpdates.slice().sort((a, b) =>
          new Date(first(a.createdAt, a.CreatedAt, 0)) -
          new Date(first(b.createdAt, b.CreatedAt, 0))
        )
      : [];

    const timeline = [];

    if (ticket.submittedAt) {
      timeline.push({
        title: "Submitted",
        detail: "Service request was submitted",
        date: ticket.submittedAt
      });
    }

    const firstUpdateDate = updates.length
      ? first(updates[0].createdAt, updates[0].CreatedAt)
      : "";

    if (ticket.department) {
      timeline.push({
        title: "Assigned Technician / Team",
        detail: ticket.department,
        date: firstUpdateDate
      });
    }

    updates.forEach(update => {
      const status = normalizeStatus(
        first(update.status, update.Status)
      );

      const note = first(
        update.note,
        update.Note,
        ""
      );

      const eventTitle =
        status === "resolved" ? "Closed / Resolved" :
        status === "rejected" ? "Rejected by Admin" :
        status === "cancelled" ? "Cancelled" :
        status === "in progress" ? "Reviewed / Approved by Admin" :
        "Ticket Updated";

      timeline.push({
        title: eventTitle,
        detail: note || (
          status === "in progress"
            ? (
                ticket.department
                  ? `Assigned to ${ticket.department}`
                  : "Ticket reviewed by administrator"
              )
            : `Status changed to ${status}`
        ),
        date: first(update.createdAt, update.CreatedAt)
      });
    });

    if (
      !timeline.length ||
      !timeline.some(item =>
        /resolved|rejected|cancelled/i.test(item.title)
      )
    ) {
      timeline.push({
        title:
          ticket.status === "resolved"
            ? "Closed / Resolved"
            : ticket.status === "rejected"
              ? "Rejected by Admin"
              : "Cancelled",

        detail:
          ticket.notes ||
          "Closure timestamp or audit event was not recorded in the available ticket data.",

        date: closureDate(ticket)
      });
    }

    const statusLabel =
      ticket.status[0].toUpperCase() +
      ticket.status.slice(1);

    const noteTitle =
      ticket.status === "resolved"
        ? "Resolution Notes"
        : "Rejection / Cancellation Notes";

    const attachment = ticket.photoUrl
      ? `<img class="attachment-preview"
              src="${escapeHtml(ticket.photoUrl)}"
              alt="Ticket attachment preview">`
      : "";

    document.getElementById("modal-title").textContent =
      `#${ticket.id}`;

    document.getElementById("modal-content").innerHTML = `
      <section class="modal-section">
        <h3>Ticket Summary</h3>

        <div class="summary-grid">
          ${addField("Ticket ID", `#${ticket.id}`)}
          ${addField("Title", ticket.title)}
          ${addField("Category", ticket.category)}
          ${addField("Location", ticket.location)}
          ${addField("Reporter Info", ticket.reporter)}

          <div class="detail-field">
            <label>Final Status</label>
            <div>
              <span class="status-badge ${ticket.status}">
                ${statusLabel}
              </span>
            </div>
          </div>

          ${addField("Assigned To", ticket.department || "Unassigned")}
        </div>
      </section>

      <section class="modal-section">
        <h3>Activity Timeline / Audit Trail</h3>

        <div class="audit-list">
          ${timeline.map(item => `
            <div class="audit-item">
              <span class="audit-dot"></span>
              <div>
                <strong>${escapeHtml(item.title)}</strong>
                <span>
                  ${escapeHtml(item.detail)}
                  ${item.date
                    ? ` · ${escapeHtml(formatDateTime(item.date))}`
                    : ""}
                </span>
              </div>
            </div>
          `).join("")}
        </div>
      </section>

      <section class="modal-section">
        <h3>${noteTitle}</h3>
        <div class="audit-note">
          ${escapeHtml(
            ticket.notes ||
            "No additional notes were recorded for this ticket."
          )}
        </div>
        ${attachment}
      </section>
    `;

    document.getElementById("reopen-ticket").hidden =
      !["resolved", "rejected", "cancelled"].includes(ticket.status);

    modal.hidden = false;
    document.body.style.overflow = "hidden";
  };

  // CLOSE MODAL
  const closeModal = () => {
    modal.hidden = true;
    confirmDialog.hidden = true;
    document.body.style.overflow = "";
    selectedTicket = null;
  };

  // REOPEN TICKET
  const reopen = async () => {
    if (!selectedTicket) return;

    const button = document.getElementById("confirm-reopen");

    button.disabled = true;
    button.textContent = "Reopening...";

    try {
      const response = await fetch(
        `${API}/${encodeURIComponent(selectedTicket.id)}`,
        {
          method: "PUT",
          headers: {
            "Content-Type": "application/json"
          },

          body: JSON.stringify({
            status: "Submitted",
            progress: 0,
            assignedDepartment: "",
            note: "Ticket reopened from Ticket History by an administrator."
          })
        }
      );

      if (!response.ok) {
        throw new Error(`API returned ${response.status}`);
      }

      const updated = await response.json();

      const saved = readSaved();

      if (saved[selectedTicket.id]) {
        saved[selectedTicket.id] = {
          ...saved[selectedTicket.id],
          ...updated,
          status: "Submitted",
          progress: 0
        };

        localStorage.setItem(
          STORAGE_KEY,
          JSON.stringify(saved)
        );
      }

      tickets = tickets.filter(
        ticket => ticket.id !== selectedTicket.id
      );

      updateSummary();
      renderCategories();
      render();

      closeModal();

      alert(
        "Ticket reopened. It is now Submitted and will appear in Incoming Tickets."
      );

    } catch (error) {
      console.error("Could not reopen ticket", error);

      alert(
        "Could not reopen this ticket. Check that the SnapFix API is running, then try again."
      );

    } finally {
      button.disabled = false;
      button.textContent = "Yes, reopen ticket";
    }
  };

  // EXPORT CSV
  const exportCsv = () => {
    const rows = visibleTickets();

    const columns = [
      "Ticket ID",
      "Title",
      "Description",
      "Category",
      "Location",
      "Assigned To",
      "Reporter",
      "Date Submitted",
      "Date Resolved / Closed",
      "Final Status",
      "Notes"
    ];

    const quote = value =>
      `"${String(value ?? "").replace(/"/g, '""')}"`;

    const csv = [
      columns.map(quote).join(","),

      ...rows.map(ticket => [
        ticket.id,
        ticket.title,
        ticket.description,
        ticket.category,
        ticket.location,
        ticket.department || "Unassigned",
        ticket.reporter,
        formatDate(ticket.submittedAt),
        formatDate(closureDate(ticket)),
        ticket.status,
        ticket.notes
      ].map(quote).join(","))
    ].join("\r\n");

    const blob = new Blob(
      ["\uFEFF" + csv],
      { type: "text/csv;charset=utf-8;" }
    );

    const url = URL.createObjectURL(blob);

    const link = document.createElement("a");

    link.href = url;

    link.download =
      `snapfix-ticket-history-${new Date().toISOString().slice(0, 10)}.csv`;

    document.body.appendChild(link);
    link.click();
    link.remove();

    URL.revokeObjectURL(url);
  };

  // LOAD TICKETS FROM API
  const loadTickets = async () => {
    try {
      const response = await fetch(API);

      if (!response.ok) {
        throw new Error(`API returned ${response.status}`);
      }

      const data = await response.json();

      tickets = loadMergedTickets(
        Array.isArray(data) ? data : []
      );

      const archived = tickets.filter(isHistory);

      await Promise.all(
        archived.map(async ticket => {
          try {
            const updatesResponse = await fetch(
              `${API}/${encodeURIComponent(ticket.id)}/updates`
            );

            if (!updatesResponse.ok) return;

            const updates = await updatesResponse.json();

            if (!Array.isArray(updates)) return;

            const terminal = updates
              .filter(update =>
                ["resolved", "rejected", "cancelled"].includes(
                  normalizeStatus(
                    first(update.status, update.Status)
                  )
                )
              )
              .sort((a, b) =>
                new Date(first(b.createdAt, b.CreatedAt, 0)) -
                new Date(first(a.createdAt, a.CreatedAt, 0))
              )[0];

            if (terminal) {
              ticket.closedAt = first(
                terminal.createdAt,
                terminal.CreatedAt,
                ticket.closedAt
              );
            }

          } catch (auditError) {
            console.info(
              `No audit dates available for ${ticket.id}`,
              auditError
            );
          }
        })
      );

      dataNote.textContent = "Live ticket data";

    } catch (error) {
      console.warn("Could not load live ticket data", error);

      tickets = loadMergedTickets([]);

      dataNote.textContent = tickets.length
        ? "Showing locally cached ticket data"
        : "API unavailable · no cached history";
    }

    updateSummary();
    renderCategories();
    render();

    const incoming = tickets.filter(
      ticket =>
        ticket.status === "submitted" &&
        !ticket.department
    ).length;

    const incomingCount =
      document.getElementById("incoming-ticket-count");

    if (incomingCount) {
      incomingCount.textContent = incoming;
    }
  };

  // EVENT LISTENERS
  search.addEventListener("input", render);

  categoryFilter.addEventListener("change", render);

  document.querySelectorAll("[data-status]").forEach(button => {
    button.addEventListener("click", () => {
      activeStatus = button.dataset.status;

      document.querySelectorAll("[data-status]").forEach(item => {
        item.classList.toggle("active", item === button);
      });

      render();
    });
  });

  document.getElementById("export-csv")
    .addEventListener("click", exportCsv);

  document.getElementById("close-modal")
    .addEventListener("click", closeModal);

  document.getElementById("modal-close-footer")
    .addEventListener("click", closeModal);

  modal.addEventListener("click", event => {
    if (event.target === modal) {
      closeModal();
    }
  });

  document.getElementById("reopen-ticket")
    .addEventListener("click", () => {
      confirmDialog.hidden = false;
    });

  document.getElementById("cancel-reopen")
    .addEventListener("click", () => {
      confirmDialog.hidden = true;
    });

  document.getElementById("confirm-reopen")
    .addEventListener("click", reopen);

  confirmDialog.addEventListener("click", event => {
    if (event.target === confirmDialog) {
      confirmDialog.hidden = true;
    }
  });

  document.addEventListener("keydown", event => {
    if (event.key !== "Escape") return;

    if (!confirmDialog.hidden) {
      confirmDialog.hidden = true;
      return;
    }

    closeModal();
  });

  window.addEventListener("pageshow", loadTickets);

  window.addEventListener("storage", event => {
    if (event.key === STORAGE_KEY) {
      loadTickets();
    }
  });

  // INITIALIZE
  loadTickets();
});
