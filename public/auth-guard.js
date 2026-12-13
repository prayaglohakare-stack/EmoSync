
(async function protectDashboard() {

    document.documentElement.style.visibility = "hidden";

    try {
        const { data, error } =
            await supabaseClient.auth.getSession();

        if (error) throw error;

        if (!data.session) {
            window.location.replace("/auth.html");
            return;
        }

        window.emosyncUser = data.session.user;

        document.documentElement.style.visibility = "visible";

        console.log("EMOSYNC: User authenticated!");

        window.emosyncGetToken = async () => (await supabaseClient.auth.getSession()).data.session?.access_token;

        // Load the existing application
        const appScript = document.createElement("script");
        appScript.src = "/app.js";

        appScript.onload = function () {
            console.log("EMOSYNC app.js loaded successfully!");
        };

        appScript.onerror = function () {
            console.error("Could not load app.js");
        };

        document.body.appendChild(appScript);

        // Find the logout button
        const logoutBtn = document.getElementById("logoutBtn");

        if (!logoutBtn) {
            console.error("Logout button not found!");
            return;
        }

        console.log("Logout button found!");

        // Attach logout event
        logoutBtn.addEventListener("click", async function () {

            console.log("Logout button clicked!");

            logoutBtn.disabled = true;
            logoutBtn.textContent = "Logging out...";

            try {
                const { error } =
                    await supabaseClient.auth.signOut();

                if (error) throw error;

                window.location.replace("/auth.html");

            } catch (err) {

                console.error("Logout failed:", err);

                alert("Logout failed: " + err.message);

                logoutBtn.disabled = false;
                logoutBtn.textContent = "Log Out";
            }
        });

    } catch (err) {

        console.error("Authentication error:", err);
        window.location.replace("/auth.html");

    }

})();
