// Top banner when a citizen files a new report from the mobile app.
// Primary channel: the /ws/notifications WebSocket. If the socket cannot
// stay open, the 20-second poll below keeps working as a fallback.
(function () {
    const API = "http://localhost:5141";
    const WS_URL = API.replace(/^http/, "ws") + "/ws/notifications?role=admin";
    const SEEN_KEY = "snapfixAdminSeenTickets";
    const POLL_MS = 20000;
    const RETRY_MS = 3000;

    const SELF = new URL(document.currentScript.src);
    const REVIEW_PAGE = new URL("../review/rev.html", SELF).href;

    const seen = new Set(JSON.parse(localStorage.getItem(SEEN_KEY) || "[]"));
    let seeded = localStorage.getItem(SEEN_KEY) !== null;

    let socket = null;
    let live = false;
    let retryTimer = null;

    function save() {
        localStorage.setItem(SEEN_KEY, JSON.stringify([...seen].slice(-500)));
    }

    function banner(ticket) {
        document.getElementById("admin-notify-banner")?.remove();

        const el = document.createElement("div");
        el.id = "admin-notify-banner";
        el.style.cssText =
            "position:fixed;top:16px;left:50%;transform:translateX(-50%);" +
            "z-index:9999;background:#fff;border-left:4px solid #EC2D6E;" +
            "border-radius:10px;box-shadow:0 8px 24px rgba(0,0,0,.18);" +
            "padding:14px 18px;display:flex;gap:14px;align-items:center;" +
            "max-width:520px;font:14px/1.45 system-ui,sans-serif";

        const text = document.createElement("div");
        const strong = document.createElement("strong");
        strong.textContent = "New report received";
        text.append(strong, document.createElement("br"));
        text.append(
            `${ticket.title || "Untitled"} — ${ticket.location || "Unknown location"}`
        );

        const view = document.createElement("a");
        view.href = `${REVIEW_PAGE}?id=${encodeURIComponent(ticket.id)}`;
        view.textContent = "View";
        view.style.cssText = "color:#EC2D6E;font-weight:600;text-decoration:none";

        const dismiss = document.createElement("button");
        dismiss.type = "button";
        dismiss.textContent = "Dismiss";
        dismiss.style.cssText =
            "border:0;background:none;color:#777;cursor:pointer;font:inherit";
        dismiss.onclick = () => el.remove();

        el.append(text, view, dismiss);
        document.body.appendChild(el);
        setTimeout(() => el.remove(), 12000);
    }

    async function poll() {
        try {
            const res = await fetch(`${API}/api/tickets`);
            if (!res.ok) return;
            const tickets = await res.json();
            if (!Array.isArray(tickets)) return;

            const fresh = [];
            for (const t of tickets) {
                const id = String(t.id ?? t.Id ?? "");
                if (!id) continue;
                if (!seen.has(id)) {
                    seen.add(id);
                    if (seeded) fresh.push(t);
                }
            }
            save();

            // First successful poll is the baseline: never pop for old tickets.
            if (!seeded) {
                seeded = true;
                return;
            }

            if (fresh.length === 1) {
                banner(fresh[0]);
            } else if (fresh.length > 1) {
                banner({ title: `${fresh.length} new reports`, location: "" });
            }
        } catch (_) {
            // Backend down; try again on the next tick.
        }
    }

    function onRealtime(event) {
        let data;
        try {
            data = JSON.parse(event.data);
        } catch (_) {
            return;
        }

        // Pages that need the event (for example the open conversation) listen
        // for this instead of opening their own socket.
        document.dispatchEvent(
            new CustomEvent("snapfix:realtime", { detail: data })
        );

        if (data.type !== "ticket.created" || !data.ticket) return;

        const id = String(data.ticket.id ?? "");
        if (!id || seen.has(id)) return;
        seen.add(id);
        save();
        seeded = true;
        banner(data.ticket);
    }

    function scheduleReconnect() {
        if (retryTimer) return;
        retryTimer = setTimeout(function () {
            retryTimer = null;
            connectRealtime();
        }, RETRY_MS);
    }

    function connectRealtime() {
        try {
            socket = new WebSocket(WS_URL);
        } catch (_) {
            scheduleReconnect();
            return;
        }

        socket.onopen = function () {
            live = true;
            // Catch up on reports filed while the socket was down.
            poll();
        };

        socket.onmessage = onRealtime;

        socket.onclose = function () {
            live = false;
            socket = null;
            scheduleReconnect();
        };

        socket.onerror = function () {
            try {
                socket.close();
            } catch (_) {
                // onclose schedules the retry.
            }
        };
    }

    // Seed the baseline first, then open the push channel.
    poll().finally(connectRealtime);

    setInterval(function () {
        if (!live) poll();
    }, POLL_MS);
})();
