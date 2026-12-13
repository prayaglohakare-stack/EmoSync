const clip = (v, max) => (typeof v === "string" ? v.slice(0, max) : "");

/**
 * Accepts only HTTPS URLs hosted on jamendo.com or a subdomain of jamendo.com.
 */
function isJamendoUrl(u) {
    if (typeof u !== "string") return false;
    try {
        const url = new URL(u);
        return url.protocol === "https:" &&
            (url.hostname === "jamendo.com" || url.hostname.endsWith(".jamendo.com"));
    } catch {
        return false;
    }
}

/**
 * Validates and normalizes a client-supplied track against localTracks or Jamendo URLs.
 */
function resolveTrack(input, localTracks = []) {
    if (!input || typeof input !== "object") return null;
    const local = localTracks.find((t) => t.id === input.id);
    if (local) {
        return {
            id: local.id,
            title: clip(local.title, 100),
            artist: clip(local.artist, 100),
            url: local.url
        };
    }
    if (typeof input.id === "string" && input.id.startsWith("jm-") && isJamendoUrl(input.url)) {
        return {
            id: clip(input.id, 40),
            title: clip(input.title, 100),
            artist: clip(input.artist, 100),
            url: input.url
        };
    }
    return null;
}

module.exports = {
    clip,
    isJamendoUrl,
    resolveTrack
};
