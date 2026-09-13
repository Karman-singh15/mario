# Synced save states

Progress belongs to a Clerk account, and the snapshots follow it to any device
the player signs in on. Three things have to be connected once for that to
work. Until they are, the site still plays: the rack simply says that saving
needs an account.

## 1. Clerk — who the player is

1. Create an application at <https://dashboard.clerk.com>.
2. Copy its **publishable key** (`pk_test_…`) into `.env.local`:

   ```
   VITE_CLERK_PUBLISHABLE_KEY=pk_test_…
   ```

   Publishable keys are meant to ship in the bundle — they name the Clerk
   instance and authorise nothing. The secret key is never needed here; this is
   a front end with no server of its own.

## 2. Supabase — where the snapshots live

1. Create a project at <https://supabase.com>.
2. Open **SQL Editor → New query**, paste `schema.sql` from this folder, run it.
   That creates the `save_states` table, the private `saves` bucket, and the
   row-level-security policies that tie both to a Clerk user id.
3. From **Project Settings → API**, copy into `.env.local`:

   ```
   VITE_SUPABASE_URL=https://your-project.supabase.co
   VITE_SUPABASE_ANON_KEY=…
   ```

   The anon key is public by design. On its own it reaches nothing: every
   policy checks the Clerk user id inside the request's token.

## 3. Clerk and Supabase — introducing them

Supabase has to be told to trust tokens Clerk signed.

1. In the **Clerk** dashboard, open **Configure → Integrations** and enable the
   **Supabase** integration. Clerk will show you a **Clerk domain**
   (`https://….clerk.accounts.dev`).
2. In the **Supabase** dashboard, open **Authentication → Sign In / Providers →
   Third Party Auth**, add **Clerk**, and paste that domain.

That is the whole handshake. Clerk mints a short-lived token per request, the
Supabase client is handed it through its `accessToken` hook (see
`src/remote-saves.js`), and the policies in `schema.sql` compare the token's
`sub` claim against the row's owner.

## How the two copies stay in step

- **The device is always written first.** A save goes to IndexedDB and the
  player carries on; the upload happens behind it. Saving never waits on a
  network and never fails because of one.
- **Newest wins a slot.** On load, the rack merges what this device holds with
  what the account holds and takes the later `savedAt` of the two.
- **A displaced copy is kept.** When a newer snapshot from elsewhere takes a
  slot over, the copy this device had is set aside, and the slot grows a
  *Replaced* button that loads it. Sync is not allowed to cost anyone a run.
- **What is owed is remembered.** A snapshot the server has not acknowledged
  stays marked `pending`, and is retried on the next refresh or when the
  browser comes back online.
- **The autosave settles up twice, not constantly.** The console snapshots
  itself every 30 seconds, but that write stays on the device: uploading it
  each time would cost roughly 100 kB a minute per player for a snapshot
  almost none of them will ever load. The autosave exists for the tab that
  gets closed, and that moment announces itself — so hiding the tab and
  ejecting the cartridge are what push it. A save the player asks for goes up
  immediately. Until it syncs, the row says *this device* rather than
  *synced*.

## Cost

A snapshot is about a megabyte of machine state, gzipped to roughly **107 kB**
before it leaves the browser. Supabase's free tier is 1 GB of storage, which is
on the order of 9,000 snapshots — four per cartridge, so a couple of thousand
cartridges before anything needs paying for.

Storage is bounded by players and cartridges, not by time: a slot is replaced
in place, so a long session costs no more than a short one. Bandwidth is what
the autosave cadence protects — two uploads per session rather than two per
minute.
