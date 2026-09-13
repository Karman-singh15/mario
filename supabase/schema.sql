-- Cross-device save states, owned by Clerk accounts.
--
-- Run this once in the Supabase SQL editor (Dashboard -> SQL Editor -> New
-- query -> paste -> Run). It is idempotent: running it again changes nothing.
--
-- The split is deliberate. A snapshot is ~107 kB of gzipped machine state and
-- belongs in Storage; the rack only ever draws a label, a time and a still, so
-- that much lives in a table and can be listed in one cheap query without
-- pulling a megabyte no one asked to load.
--
-- Every policy below turns on the same fact: Clerk puts the user id in the
-- JWT's `sub` claim, and Supabase will only have verified a token that Clerk
-- actually signed. A player therefore cannot name another player's rows, and
-- the browser never gets to assert who it is.

-- --- Snapshot metadata -----------------------------------------------------

create table if not exists public.save_states (
  user_id    text        not null,
  rom_id     text        not null,   -- fingerprint of the ROM, not its title
  slot       text        not null,   -- 'auto', '1', '2', '3'
  title      text        not null,
  thumb      text,                   -- a small webp data URL of the frame
  saved_at   timestamptz not null,   -- when the player saved, not when it synced
  bytes      integer,
  updated_at timestamptz not null default now(),
  primary key (user_id, rom_id, slot)
);

-- The rack asks for one cartridge at a time.
create index if not exists save_states_owner_idx
  on public.save_states (user_id, rom_id);

alter table public.save_states enable row level security;

drop policy if exists "read own save metadata"   on public.save_states;
drop policy if exists "insert own save metadata" on public.save_states;
drop policy if exists "update own save metadata" on public.save_states;
drop policy if exists "delete own save metadata" on public.save_states;

create policy "read own save metadata" on public.save_states
  for select to authenticated
  using (user_id = auth.jwt() ->> 'sub');

create policy "insert own save metadata" on public.save_states
  for insert to authenticated
  with check (user_id = auth.jwt() ->> 'sub');

create policy "update own save metadata" on public.save_states
  for update to authenticated
  using (user_id = auth.jwt() ->> 'sub')
  with check (user_id = auth.jwt() ->> 'sub');

create policy "delete own save metadata" on public.save_states
  for delete to authenticated
  using (user_id = auth.jwt() ->> 'sub');

-- --- Snapshot blobs --------------------------------------------------------

-- Private bucket: everything is reached through a signed request as the
-- player, never by a public URL.
insert into storage.buckets (id, name, public)
values ('saves', 'saves', false)
on conflict (id) do nothing;

-- Objects are stored at <user id>/<rom id>/<slot>.gz, so the first path
-- segment is the owner and the policies can read it straight off the name.
drop policy if exists "read own snapshots"   on storage.objects;
drop policy if exists "insert own snapshots" on storage.objects;
drop policy if exists "update own snapshots" on storage.objects;
drop policy if exists "delete own snapshots" on storage.objects;

create policy "read own snapshots" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'saves'
    and (storage.foldername(name))[1] = auth.jwt() ->> 'sub'
  );

create policy "insert own snapshots" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'saves'
    and (storage.foldername(name))[1] = auth.jwt() ->> 'sub'
  );

create policy "update own snapshots" on storage.objects
  for update to authenticated
  using (
    bucket_id = 'saves'
    and (storage.foldername(name))[1] = auth.jwt() ->> 'sub'
  )
  with check (
    bucket_id = 'saves'
    and (storage.foldername(name))[1] = auth.jwt() ->> 'sub'
  );

create policy "delete own snapshots" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'saves'
    and (storage.foldername(name))[1] = auth.jwt() ->> 'sub'
  );
