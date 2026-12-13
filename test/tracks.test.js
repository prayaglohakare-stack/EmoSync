const test = require("node:test");
const assert = require("node:assert/strict");
const { isJamendoUrl, resolveTrack } = require("../lib/tracks");

const LOCAL_TRACKS = [
    {
        id: "sample",
        title: "Sample Track",
        artist: "EmoSync",
        url: "/audio/sample.wav"
    }
];

test("isJamendoUrl accepts https jamendo hosts", () => {
    assert.equal(isJamendoUrl("https://jamendo.com/track.mp3"), true);
    assert.equal(isJamendoUrl("https://prod-1.storage.jamendo.com/?trackid=1&format=mp32"), true);
});

test("isJamendoUrl rejects http, lookalike hosts, and non-strings", () => {
    assert.equal(isJamendoUrl("http://storage.jamendo.com/track.mp3"), false);
    assert.equal(isJamendoUrl("https://jamendo.com.evil.com/track.mp3"), false);
    assert.equal(isJamendoUrl("https://eviljamendo.com/track.mp3"), false);
    assert.equal(isJamendoUrl("not a url"), false);
    assert.equal(isJamendoUrl(null), false);
    assert.equal(isJamendoUrl(12345), false);
    assert.equal(isJamendoUrl({ toString: () => "https://jamendo.com/x.mp3" }), false);
});

test("resolveTrack normalizes valid jm- track and clips title/artist to 100 chars", () => {
    const longTitle = "T".repeat(150);
    const longArtist = "A".repeat(130);
    const resolved = resolveTrack({
        id: "jm-42",
        title: longTitle,
        artist: longArtist,
        url: "https://storage.jamendo.com/audio/42.mp3"
    }, LOCAL_TRACKS);

    assert.deepEqual(resolved, {
        id: "jm-42",
        title: "T".repeat(100),
        artist: "A".repeat(100),
        url: "https://storage.jamendo.com/audio/42.mp3"
    });
});

test("resolveTrack rejects unknown id and invalid jamendo urls", () => {
    assert.equal(resolveTrack({
        id: "custom-1",
        title: "Unknown",
        artist: "Someone",
        url: "https://storage.jamendo.com/audio/1.mp3"
    }, LOCAL_TRACKS), null);

    assert.equal(resolveTrack({
        id: "jm-1",
        title: "Insecure",
        artist: "Someone",
        url: "http://storage.jamendo.com/audio/1.mp3"
    }, LOCAL_TRACKS), null);

    assert.equal(resolveTrack(null, LOCAL_TRACKS), null);
});

test("resolveTrack resolves local id from provided list instead of client fields", () => {
    const resolved = resolveTrack({
        id: "sample",
        title: "Spoofed",
        artist: "Attacker",
        url: "https://evil.example.com/spoof.mp3"
    }, LOCAL_TRACKS);

    assert.deepEqual(resolved, {
        id: "sample",
        title: "Sample Track",
        artist: "EmoSync",
        url: "/audio/sample.wav"
    });
});
