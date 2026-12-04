
// ========================================
// EMOSYNC AUTHENTICATION
// Signup + Login + Session Management
// ========================================

const loginTab = document.getElementById("loginTab");
const signupTab = document.getElementById("signupTab");

const loginForm = document.getElementById("loginForm");
const signupForm = document.getElementById("signupForm");

const formTitle = document.getElementById("formTitle");
const formSubtitle = document.getElementById("formSubtitle");
const authMessage = document.getElementById("authMessage");

function showMessage(message, type) {
    authMessage.textContent = message;
    authMessage.className = type;
    authMessage.style.display = "block";
}

// Switch to Login
function showLogin() {
    loginForm.hidden = false;
    signupForm.hidden = true;

    loginTab.classList.add("active");
    signupTab.classList.remove("active");

    formTitle.textContent = "Welcome back!";
    formSubtitle.textContent =
        "Sign in and continue your music journey.";

    authMessage.style.display = "none";
}

// Switch to Signup
function showSignup() {
    loginForm.hidden = true;
    signupForm.hidden = false;

    signupTab.classList.add("active");
    loginTab.classList.remove("active");

    formTitle.textContent = "Create your account";
    formSubtitle.textContent =
        "Start sharing your music moments.";

    authMessage.style.display = "none";
}

loginTab.addEventListener("click", showLogin);
signupTab.addEventListener("click", showSignup);

// ========================================
// SIGNUP
// ========================================

signupForm.addEventListener("submit", async (event) => {
    event.preventDefault();

    const displayName =
        document.getElementById("displayName").value.trim();

    const username =
        document.getElementById("username").value.trim().toLowerCase();

    const email =
        document.getElementById("signupEmail").value.trim();

    const password =
        document.getElementById("signupPassword").value;

    if (!/^[a-zA-Z0-9_]{3,20}$/.test(username)) {
        showMessage(
            "Username must contain 3–20 letters, numbers or underscores.",
            "error"
        );
        return;
    }

    if (!displayName) {
        showMessage("Please enter your name.", "error");
        return;
    }

    const submitButton = signupForm.querySelector("button");

    submitButton.disabled = true;
    submitButton.textContent = "Creating account...";

    try {
        const { data, error } =
            await supabaseClient.auth.signUp({
                email,
                password,
                options: {
                    data: {
                        username,
                        display_name: displayName
                    },
                    emailRedirectTo:
                        window.location.origin + "/auth.html"
                }
            });

        if (error) throw error;

        if (data.session) {
            showMessage(
                "Account created successfully! Redirecting...",
                "success"
            );

            window.location.replace("/index.html");
        } else {
            showMessage(
                "Account created! Please check your email and confirm your address.",
                "success"
            );

            signupForm.reset();
        }

    } catch (error) {
        console.error("Signup error:", error);
        showMessage(error.message, "error");

    } finally {
        submitButton.disabled = false;
        submitButton.textContent = "Create my account →";
    }
});

// ========================================
// LOGIN
// ========================================

loginForm.addEventListener("submit", async (event) => {
    event.preventDefault();

    const email =
        document.getElementById("loginEmail").value.trim();

    const password =
        document.getElementById("loginPassword").value;

    const submitButton = loginForm.querySelector("button");

    submitButton.disabled = true;
    submitButton.textContent = "Signing in...";

    try {
        const { data, error } =
            await supabaseClient.auth.signInWithPassword({
                email,
                password
            });

        if (error) throw error;

        showMessage("Welcome back! Redirecting...", "success");

        window.location.replace("/index.html");

    } catch (error) {
        console.error("Login error:", error);
        showMessage(error.message, "error");

    } finally {
        submitButton.disabled = false;
        submitButton.textContent = "Login to EMOSYNC →";
    }
});

// ========================================
// CHECK EXISTING SESSION
// ========================================

async function checkExistingSession() {
    try {
        const { data, error } =
            await supabaseClient.auth.getSession();

        if (error) throw error;

        if (data.session) {
            window.location.replace("/index.html");
        }

    } catch (error) {
        console.error("Session check failed:", error);
    }
}

checkExistingSession();

console.log("EMOSYNC authentication initialized!");
