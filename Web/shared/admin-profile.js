
(function () {
    const storageKey = "snapfixStaff";

    function readProfile() {
        try {
            return JSON.parse(localStorage.getItem(storageKey)) || null;
        } catch (error) {
            return null;
        }
    }

    function initialsFor(name) {
        const source = String(name || "").trim();

        if (!source) return "SF";

        const words = source.split(/\s+/).filter(Boolean);

        if (words.length >= 2) {
            return (words[0][0] + words[words.length - 1][0]).toUpperCase();
        }

        return source.slice(0, 2).toUpperCase();
    }

    function hydrate() {
        const profile = readProfile();

        const fullName = profile?.fullName?.trim() || "";
        const email = profile?.email?.trim() || "";
        const role = profile?.role || "";

        const displayName = fullName || email || "Staff account";
        const detail = email || "Not signed in";
        const displayRole = role || "Staff";

        document.querySelectorAll("[data-profile-name]").forEach((element) => {
            element.textContent = displayName;
        });

        document.querySelectorAll("[data-profile-detail]").forEach((element) => {
            element.textContent = detail;
        });

        document.querySelectorAll("[data-profile-avatar]").forEach((element) => {
            element.textContent = initialsFor(fullName || email);
        });

        document.querySelectorAll(".admin-role").forEach((element) => {
            element.textContent = displayRole;
        });
    }

    function bindSignOut() {
        document.querySelectorAll("[data-sign-out]").forEach((button) => {
            button.addEventListener("click", () => {
                localStorage.removeItem("jwtToken");
                localStorage.removeItem(storageKey);

                window.location.href = "../loginui/loginUI.html";
            });
        });
    }

    function init() {
        hydrate();
        bindSignOut();
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", init);
    } else {
        init();
    }
})();
