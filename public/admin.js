
const trackForm = document.getElementById("trackForm");
const trackList = document.getElementById("trackList");
const adminMessage = document.getElementById("adminMessage");
const addTrackBtn = document.getElementById("addTrackBtn");

let currentUser = null;

// 1. Verify admin access
async function verifyAdmin() {
    const { data, error } = await supabaseClient.auth.getUser();

    if (error || !data.user) {
        window.location.replace("/auth.html");
        return false;
    }

    currentUser = data.user;

    const { data: admin, error: adminError } =
        await supabaseClient
            .from("emosync_admins")
            .select("user_id")
            .eq("user_id", currentUser.id)
            .maybeSingle();

    if (adminError || !admin) {
        document.body.innerHTML = `
            <main style="padding:40px;text-align:center">
                <h2>Access Denied</h2>
                <p>This account does not have admin permissions.</p>
                <a href="/">Return to EMOSYNC</a>
            </main>
        `;
        return false;
    }

    return true;
}

// 2. Load available tracks
async function loadTracks() {
    trackList.textContent = "Loading music library...";

    const { data, error } = await supabaseClient
        .from("tracks")
        .select("id,title,artist,album,is_available,storage_path")
        .order("created_at", { ascending: false });

    if (error) {
        trackList.textContent = "Unable to load tracks: " + error.message;
        return;
    }

    trackList.replaceChildren();

    if (!data.length) {
        trackList.textContent = "Your music library is empty.";
        return;
    }

    data.forEach(track => {
        const item = document.createElement("div");
        item.style.padding = "14px 0";
        item.style.borderBottom = "1px solid #EAE6F5";

        const title = document.createElement("strong");
        title.textContent = track.title;

        const artist = document.createElement("p");
        artist.textContent = track.artist;

        const status = document.createElement("small");
        status.textContent = track.is_available
            ? "Available"
            : "Not published";

        item.append(title, artist, status);
        trackList.appendChild(item);
    });
}

// 3. Upload and register a track
trackForm.addEventListener("submit", async (event) => {
    event.preventDefault();

    if (!currentUser) return;

    const title = document.getElementById("trackTitle").value.trim();
    const artist = document.getElementById("trackArtist").value.trim();
    const album = document.getElementById("trackAlbum").value.trim();
    const artwork = document.getElementById("trackArtwork").value.trim();
    const duration = document.getElementById("trackDuration").value;
    const audioFile = document.getElementById("trackAudio").files[0];

    if (!title || !artist || !audioFile) {
        adminMessage.textContent = "Please complete all required fields.";
        return;
    }

    const allowedTypes = [
        "audio/mpeg",
        "audio/mp4",
        "audio/wav",
        "audio/ogg"
    ];

    if (!allowedTypes.includes(audioFile.type)) {
        adminMessage.textContent = "Unsupported audio format.";
        return;
    }

    if (audioFile.size > 20 * 1024 * 1024) {
        adminMessage.textContent = "Audio file must be 20 MB or smaller.";
        return;
    }

    addTrackBtn.disabled = true;
    adminMessage.textContent = "Uploading your track...";

    const fileExtension = audioFile.name.split(".").pop().toLowerCase();
    const filePath = `library/${crypto.randomUUID()}.${fileExtension}`;

    try {
        // Upload audio to private Supabase Storage
        const { error: uploadError } = await supabaseClient
            .storage
            .from("emosync-audio")
            .upload(filePath, audioFile, {
                contentType: audioFile.type,
                upsert: false
            });

        if (uploadError) throw uploadError;

        // Save song details in tracks table
        const { error: insertError } = await supabaseClient
            .from("tracks")
            .insert({
                title,
                artist,
                album: album || null,
                artwork_url: artwork || null,
                source: "curated",
                storage_path: filePath,
                duration_seconds: duration ? Number(duration) : null,
                is_available: true,
                created_by: currentUser.id
            });

        if (insertError) {
            // Remove uploaded file if database registration fails
            await supabaseClient
                .storage
                .from("emosync-audio")
                .remove([filePath]);

            throw insertError;
        }

        adminMessage.textContent = "Track added successfully!";
        trackForm.reset();

        await loadTracks();

    } catch (error) {
        console.error("Track upload error:", error);
        adminMessage.textContent = "Error: " + error.message;
    } finally {
        addTrackBtn.disabled = false;
    }
});

// 4. Admin logout
document.getElementById("adminLogoutBtn").addEventListener("click", async () => {
    const { error } = await supabaseClient.auth.signOut();

    if (error) {
        adminMessage.textContent = "Logout failed: " + error.message;
        return;
    }

    window.location.replace("/auth.html");
});

// 5. Start admin dashboard
async function initializeAdmin() {
    const isAdmin = await verifyAdmin();

    if (isAdmin) {
        await loadTracks();
    }
}

initializeAdmin();
