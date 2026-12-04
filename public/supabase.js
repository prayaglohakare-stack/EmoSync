const SUPABASE_URL = "https://nknyasjyigvygmgymprk.supabase.co";

const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_mNdmgcqdg7TAq40WSvnQJA_tGvpw0Ei";

const supabaseClient = window.supabase.createClient(
    SUPABASE_URL,
    SUPABASE_PUBLISHABLE_KEY
);
console.log("EMOSYNC Supabase connected!");