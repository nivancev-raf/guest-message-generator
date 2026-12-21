-- Guest Message Generator - database schema (Supabase / Postgres)
-- Run once in Supabase Dashboard -> SQL Editor.
-- This file contains NO apartment data. Data is inserted separately and is never committed.

-- ---------------------------------------------------------------------------
-- Apartments: one row per apartment, owned by a single user
-- ---------------------------------------------------------------------------
create table if not exists public.apartments (
    id               uuid primary key default gen_random_uuid(),
    owner_id         uuid not null default auth.uid() references auth.users (id) on delete cascade,
    name             text not null,          -- label shown in the dropdown
    building         text,
    address          text,
    apartment_number text,
    entrance         text,
    floor            text,
    parking_spot     text,
    garage_level     text,
    garage_pillar    text,                   -- optional pillar in the garage, e.g. "K6"
    sort_order       integer not null default 0,
    -- Custom message templates per language:
    -- { "sr": { "reservation": "...", "reservation_no_transport": "...", "garage": "..." }, "en": { ... } }
    -- Missing keys fall back to the default templates in templates.js
    templates        jsonb not null default '{}'::jsonb,
    created_at       timestamptz not null default now(),
    updated_at       timestamptz not null default now()
);

-- Added later; safe to run on an existing database
alter table public.apartments add column if not exists garage_pillar text;

create index if not exists apartments_owner_idx on public.apartments (owner_id, sort_order);

-- ---------------------------------------------------------------------------
-- Profiles: display name ("Hello {name}!") and default apartment per user
-- ---------------------------------------------------------------------------
create table if not exists public.profiles (
    id                   uuid primary key references auth.users (id) on delete cascade,
    display_name         text not null,
    default_apartment_id uuid references public.apartments (id) on delete set null
);

-- ---------------------------------------------------------------------------
-- Subscriptions: free trial + Polar subscription state, one row per user.
-- Users can only READ their own row. Only the polar-webhook Edge Function
-- (service role) changes it, so nobody can make themselves "paid" from the browser.
-- ---------------------------------------------------------------------------
create table if not exists public.subscriptions (
    user_id            uuid primary key references auth.users (id) on delete cascade,
    trial_ends_at      timestamptz not null default (now() + interval '7 days'),
    free_forever       boolean not null default false,  -- accounts from before payments existed
    -- active, on_trial, cancelled (paid until ends_at), past_due, paused, unpaid, expired
    status             text,
    renews_at          timestamptz,                     -- next payment
    ends_at            timestamptz,                     -- access ends (cancelled / expired)
    card_brand         text,
    card_last_four     text,
    provider_subscription_id text unique,               -- the payment provider's (Polar) ids
    provider_customer_id     text,
    provider_updated_at      timestamptz,               -- ignores webhooks that arrive out of order
    updated_at         timestamptz not null default now()
);

-- First version of this table (Lemon Squeezy) used ls_* column names
do $$
begin
    if exists (select 1 from information_schema.columns
               where table_schema = 'public' and table_name = 'subscriptions' and column_name = 'ls_subscription_id') then
        alter table public.subscriptions rename column ls_subscription_id to provider_subscription_id;
        alter table public.subscriptions rename column ls_customer_id to provider_customer_id;
        alter table public.subscriptions rename column ls_updated_at to provider_updated_at;
    end if;
end $$;

-- ---------------------------------------------------------------------------
-- Keep updated_at fresh
-- ---------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
    new.updated_at = now();
    return new;
end;
$$;

drop trigger if exists apartments_set_updated_at on public.apartments;
create trigger apartments_set_updated_at
    before update on public.apartments
    for each row execute function public.set_updated_at();

drop trigger if exists subscriptions_set_updated_at on public.subscriptions;
create trigger subscriptions_set_updated_at
    before update on public.subscriptions
    for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- New accounts: create the profile and start the 7-day trial once the email is
-- CONFIRMED, not at sign-up. Unconfirmed sign-ups (typos, fake addresses) leave no
-- rows in our tables, and nobody loses trial days while the confirmation email waits.
-- The name comes from the sign-up form, else the Google account (full_name / name),
-- else the email prefix.
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    insert into public.profiles (id, display_name)
    values (
        new.id,
        coalesce(
            nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''),
            nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''),
            nullif(trim(new.raw_user_meta_data ->> 'name'), ''),
            split_part(new.email, '@', 1)
        )
    )
    on conflict (id) do nothing;
    -- The trial starts now (table defaults), i.e. at confirmation
    insert into public.subscriptions (user_id)
    values (new.id)
    on conflict (user_id) do nothing;
    return new;
end;
$$;

-- Old version created the rows at sign-up
drop trigger if exists on_auth_user_created on auth.users;

-- Confirmed by opening the link in the email
drop trigger if exists on_auth_user_confirmed on auth.users;
create trigger on_auth_user_confirmed
    after update of email_confirmed_at on auth.users
    for each row
    when (old.email_confirmed_at is null and new.email_confirmed_at is not null)
    execute function public.handle_new_user();

-- Already confirmed when created (e.g. "Confirm email" turned off, or a user added in the dashboard)
drop trigger if exists on_auth_user_created_confirmed on auth.users;
create trigger on_auth_user_created_confirmed
    after insert on auth.users
    for each row
    when (new.email_confirmed_at is not null)
    execute function public.handle_new_user();

-- Off during the clean-up below (it must not delete those accounts); created again further down
drop trigger if exists on_profile_deleted on public.profiles;

-- Rows the old version created for accounts that never confirmed: they come back
-- (with a fresh trial) if the account is confirmed later
delete from public.subscriptions s
using auth.users u
where u.id = s.user_id and u.email_confirmed_at is null;
delete from public.profiles p
using auth.users u
where u.id = p.id and u.email_confirmed_at is null;

-- Profiles for confirmed users created before the trigger existed
insert into public.profiles (id, display_name)
select id, split_part(email, '@', 1) from auth.users
where email_confirmed_at is not null
on conflict (id) do nothing;

-- Confirmed accounts that existed before payments were added stay free forever.
-- Safe to re-run: accounts that already have a row (everyone confirmed since) are skipped.
insert into public.subscriptions (user_id, free_forever)
select id, true from auth.users
where email_confirmed_at is not null
on conflict (user_id) do nothing;

-- Deleting a profile (Table Editor / SQL) deletes the whole account: the login in
-- auth.users, and through its "on delete cascade" links the apartments (with their
-- templates) and the subscription. Users cannot delete profiles from the app (no policy).
-- Note: a running Polar subscription is NOT canceled by this; cancel it in Polar first.
create or replace function public.delete_account_with_profile()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    delete from auth.users where id = old.id;
    return old;
end;
$$;

create trigger on_profile_deleted
    after delete on public.profiles
    for each row execute function public.delete_account_with_profile();

-- ---------------------------------------------------------------------------
-- Row Level Security: every user sees and edits only their own rows
-- ---------------------------------------------------------------------------
alter table public.apartments enable row level security;
alter table public.profiles   enable row level security;
alter table public.subscriptions enable row level security;

drop policy if exists "apartments_select_own" on public.apartments;
drop policy if exists "apartments_insert_own" on public.apartments;
drop policy if exists "apartments_update_own" on public.apartments;
drop policy if exists "apartments_delete_own" on public.apartments;

create policy "apartments_select_own" on public.apartments
    for select to authenticated using (owner_id = auth.uid());
create policy "apartments_insert_own" on public.apartments
    for insert to authenticated with check (owner_id = auth.uid());
create policy "apartments_update_own" on public.apartments
    for update to authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid());
create policy "apartments_delete_own" on public.apartments
    for delete to authenticated using (owner_id = auth.uid());

drop policy if exists "profiles_select_own" on public.profiles;
drop policy if exists "profiles_update_own" on public.profiles;

create policy "profiles_select_own" on public.profiles
    for select to authenticated using (id = auth.uid());
create policy "profiles_update_own" on public.profiles
    for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

-- Read-only for users: there is deliberately no insert / update / delete policy
drop policy if exists "subscriptions_select_own" on public.subscriptions;
create policy "subscriptions_select_own" on public.subscriptions
    for select to authenticated using (user_id = auth.uid());

-- ---------------------------------------------------------------------------
-- API access (needed when "Automatically expose new tables" is disabled).
-- RLS above still limits every user to their own rows.
-- ---------------------------------------------------------------------------
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on public.apartments to authenticated;
grant select, update on public.profiles to authenticated;
revoke all on public.subscriptions from anon, authenticated;
grant select on public.subscriptions to authenticated;
-- The Edge Functions (polar-webhook, polar-checkout) use the service role
grant select, insert, update on public.subscriptions to service_role;
grant select on public.profiles to service_role;
-- The old keep-alive read the apartments table as anon; the write below replaces it
revoke select on public.apartments from anon;

-- ---------------------------------------------------------------------------
-- Support messages sent from the app (Profile -> Contact support).
-- Only the support-message Edge Function (service role) reads and writes them;
-- they are a backup of the emails sent to support and the basis of its rate limit.
-- ---------------------------------------------------------------------------
create table if not exists public.support_messages (
    id         bigint generated always as identity primary key,
    user_id    uuid references auth.users (id) on delete cascade,
    email      text not null,
    subject    text not null,
    message    text not null,
    status     text not null default 'pending',   -- pending, sent, failed
    created_at timestamptz not null default now()
);
create index if not exists support_messages_user_idx on public.support_messages (user_id, created_at);
alter table public.support_messages enable row level security;
revoke all on public.support_messages from anon, authenticated;
grant select, insert, update on public.support_messages to service_role;

-- ---------------------------------------------------------------------------
-- Keep-alive: the GitHub workflow calls keepalive_ping() every day.
-- A read that returns nothing did not stop the free project from being paused,
-- so the ping writes a timestamp. anon can only call the function, not touch the table.
-- ---------------------------------------------------------------------------
create table if not exists public.keepalive (
    id        integer primary key default 1 check (id = 1),
    pinged_at timestamptz not null default now()
);
alter table public.keepalive enable row level security;

create or replace function public.keepalive_ping()
returns timestamptz
language sql
security definer
set search_path = public
as $$
    insert into public.keepalive (id, pinged_at) values (1, now())
    on conflict (id) do update set pinged_at = excluded.pinged_at
    returning pinged_at;
$$;

revoke all on function public.keepalive_ping() from public;
grant execute on function public.keepalive_ping() to anon;
