# Supabase Security Review Checklist

Review each item and run the SQL below yourself in the **Supabase SQL Editor** (never run unreviewed SQL directly against production).

Columns referenced below are strictly those used in `public/admin.js` (`emosync_admins.user_id`, `tracks.id`, `tracks.title`, `tracks.artist`, `tracks.album`, `tracks.artwork_url`, `tracks.source`, `tracks.storage_path`, `tracks.duration_seconds`, `tracks.is_available`, `tracks.created_by`, `tracks.created_at`) and Storage bucket `emosync-audio`.

## Checklist

- [ ] **1. Enable RLS on `tracks` and `emosync_admins`**
  ```sql
  ALTER TABLE public.tracks ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.emosync_admins ENABLE ROW LEVEL SECURITY;
  ```

- [ ] **2. Allow authenticated users to read published tracks (`is_available = true`)**
  ```sql
  CREATE POLICY "Authenticated users can view available tracks"
  ON public.tracks
  FOR SELECT
  TO authenticated
  USING (is_available = true);
  ```

- [ ] **3. Allow admins listed in `emosync_admins` to view all tracks and manage (`INSERT` / `UPDATE` / `DELETE`) tracks**
  (`public/admin.js` lists all tracks regardless of `is_available` and inserts new rows with `created_by = currentUser.id`.)
  ```sql
  CREATE POLICY "Admins can view all tracks"
  ON public.tracks
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.emosync_admins a
      WHERE a.user_id = auth.uid()
    )
  );

  CREATE POLICY "Admins can insert tracks"
  ON public.tracks
  FOR INSERT
  TO authenticated
  WITH CHECK (
    created_by = auth.uid()
    AND EXISTS (
      SELECT 1
      FROM public.emosync_admins a
      WHERE a.user_id = auth.uid()
    )
  );

  CREATE POLICY "Admins can update tracks"
  ON public.tracks
  FOR UPDATE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.emosync_admins a
      WHERE a.user_id = auth.uid()
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.emosync_admins a
      WHERE a.user_id = auth.uid()
    )
  );

  CREATE POLICY "Admins can delete tracks"
  ON public.tracks
  FOR DELETE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.emosync_admins a
      WHERE a.user_id = auth.uid()
    )
  );
  ```

- [ ] **4. Restrict `emosync_admins` so clients have no write access**
  - Do **not** create any `INSERT`, `UPDATE`, or `DELETE` policies for `anon` or `authenticated` on `public.emosync_admins` (manage admin membership only from the Supabase Dashboard or SQL Editor).
  - Allow each authenticated user to check only their own admin membership row (required by `verifyAdmin()` in `public/admin.js`):
  ```sql
  CREATE POLICY "Users can check their own admin status"
  ON public.emosync_admins
  FOR SELECT
  TO authenticated
  USING (user_id = auth.uid());
  ```

- [ ] **5. Confirm the `emosync-audio` Storage bucket is private and uses signed URLs**
  - In **Supabase Dashboard → Storage → `emosync-audio`**, verify **Public bucket** is **OFF** (private bucket) so audio files are only served via short-lived signed URLs (`createSignedUrl`) or authorized Storage policies.
  - Ensure `storage.objects` policies on bucket `emosync-audio` restrict `INSERT`/`DELETE` to users present in `public.emosync_admins` (matching `public/admin.js`) and `SELECT` to `authenticated` users when generating signed URLs.

- [ ] **6. Rotate the previously leaked Supabase password & verify no secrets are committed**
  - Rotate the database/account password that previously appeared in `README.md` git history.
  - Confirm `.env` is gitignored and never contains a `service_role` key.
