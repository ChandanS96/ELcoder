-- ==============================================================================
-- ELcoder Remote IDE Approval Bridge — Supabase PostgreSQL Schema & RLS Policies
-- Migration: 001_initial_schema.sql
-- ==============================================================================

create extension if not exists pgcrypto;

-- ------------------------------------------------------------------------------
-- Enums
-- ------------------------------------------------------------------------------
do $$ begin
  create type public.approval_status as enum (
    'pending',
    'approved',
    'rejected',
    'edited_approved',
    'expired'
  );
exception
  when duplicate_object then null;
end $$;

do $$ begin
  create type public.risk_level as enum (
    'low',
    'medium',
    'high',
    'critical'
  );
exception
  when duplicate_object then null;
end $$;

do $$ begin
  create type public.action_type as enum (
    'terminal_command',
    'file_patch',
    'permission_request',
    'composite'
  );
exception
  when duplicate_object then null;
end $$;

do $$ begin
  create type public.delivery_status as enum (
    'pending',
    'sent',
    'delivered',
    'failed'
  );
exception
  when duplicate_object then null;
end $$;

do $$ begin
  create type public.callback_status as enum (
    'not_required',
    'pending',
    'delivered',
    'failed'
  );
exception
  when duplicate_object then null;
end $$;

-- ------------------------------------------------------------------------------
-- Shared updated_at trigger
-- ------------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = timezone('utc', now());
  return new;
end;
$$;

-- ------------------------------------------------------------------------------
-- Table: ide_runners
-- Paired local IDE / agent runners owned by a Supabase user.
-- The HMAC signing secret is stored AES-256-GCM encrypted using MASTER_ENCRYPTION_KEY
-- on the Express bridge server so a database dump never leaks raw signing secrets.
-- ------------------------------------------------------------------------------
create table if not exists public.ide_runners (
  id uuid primary key default gen_random_uuid(),
  runner_id text not null unique check (runner_id ~ '^[a-zA-Z0-9._-]{3,80}$'),
  owner_id uuid not null references auth.users (id) on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 120),
  signing_secret_encrypted text not null,
  secret_key_version integer not null default 1 check (secret_key_version >= 1),
  allowed_callback_hosts text[] not null default '{}',
  is_active boolean not null default true,
  last_seen_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_ide_runners_owner
  on public.ide_runners (owner_id, is_active);

drop trigger if exists trg_ide_runners_updated_at on public.ide_runners;
create trigger trg_ide_runners_updated_at
  before update on public.ide_runners
  for each row execute function public.set_updated_at();

-- ------------------------------------------------------------------------------
-- Table: approval_requests
-- Core state table for remote IDE permission requests.
-- ------------------------------------------------------------------------------
create table if not exists public.approval_requests (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  runner_id text not null references public.ide_runners (runner_id) on delete restrict,
  external_id text not null check (char_length(external_id) between 1 and 160),
  idempotency_key text not null check (char_length(idempotency_key) between 8 and 160),
  title text not null check (char_length(title) between 1 and 200),
  project_name text not null check (char_length(project_name) between 1 and 120),
  workspace_path text,
  action_type public.action_type not null default 'composite',
  terminal_command text,
  edited_command text,
  diff_summary text,
  edited_diff_summary text,
  diff_stats jsonb not null default '{"filesChanged":0,"additions":0,"deletions":0}'::jsonb,
  risk_level public.risk_level not null default 'medium',
  status public.approval_status not null default 'pending',
  decision_note text,
  decided_by uuid references auth.users (id) on delete set null,
  decided_at timestamptz,
  decision_idempotency_key text,
  expires_at timestamptz not null,
  callback_url text,
  callback_status public.callback_status not null default 'not_required',
  callback_attempts integer not null default 0 check (callback_attempts >= 0),
  callback_delivered_at timestamptz,
  callback_last_error text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint uq_approval_runner_idempotency unique (runner_id, idempotency_key),
  constraint chk_approval_payload_present check (
    coalesce(terminal_command, '') <> '' or coalesce(diff_summary, '') <> '' or coalesce(title, '') <> ''
  )
);

create index if not exists idx_approval_requests_owner_status_created
  on public.approval_requests (owner_id, status, created_at desc);

create index if not exists idx_approval_requests_pending_expiry
  on public.approval_requests (expires_at)
  where status = 'pending';

create index if not exists idx_approval_requests_runner_external
  on public.approval_requests (runner_id, external_id);

drop trigger if exists trg_approval_requests_updated_at on public.approval_requests;
create trigger trg_approval_requests_updated_at
  before update on public.approval_requests
  for each row execute function public.set_updated_at();

-- ------------------------------------------------------------------------------
-- Table: approval_events
-- Append-only immutable audit trail of every lifecycle transition.
-- ------------------------------------------------------------------------------
create table if not exists public.approval_events (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.approval_requests (id) on delete cascade,
  owner_id uuid not null references auth.users (id) on delete cascade,
  event_type text not null check (char_length(event_type) between 2 and 80),
  actor_type text not null check (actor_type in ('runner', 'user', 'system', 'n8n')),
  actor_id text not null,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_approval_events_request_created
  on public.approval_events (request_id, created_at asc);

create index if not exists idx_approval_events_owner_created
  on public.approval_events (owner_id, created_at desc);

-- ------------------------------------------------------------------------------
-- Table: webhook_nonces
-- Short-lived replay protection store for signed webhooks (service_role only).
-- ------------------------------------------------------------------------------
create table if not exists public.webhook_nonces (
  runner_id text not null,
  nonce text not null check (char_length(nonce) between 12 and 160),
  expires_at timestamptz not null,
  created_at timestamptz not null default timezone('utc', now()),
  primary key (runner_id, nonce)
);

create index if not exists idx_webhook_nonces_expires_at
  on public.webhook_nonces (expires_at);

-- ------------------------------------------------------------------------------
-- Table: notification_deliveries
-- Tracks outbound n8n -> Push / WhatsApp notification attempts and ACKs.
-- ------------------------------------------------------------------------------
create table if not exists public.notification_deliveries (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.approval_requests (id) on delete cascade,
  owner_id uuid not null references auth.users (id) on delete cascade,
  channel text not null check (channel in ('n8n_dispatch', 'whatsapp', 'web_push', 'sms', 'email')),
  provider text not null,
  status public.delivery_status not null default 'pending',
  provider_message_id text,
  attempts integer not null default 1 check (attempts >= 0),
  last_error text,
  sent_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint uq_delivery_request_channel unique (request_id, channel)
);

create index if not exists idx_notification_deliveries_owner
  on public.notification_deliveries (owner_id, created_at desc);

drop trigger if exists trg_notification_deliveries_updated_at on public.notification_deliveries;
create trigger trg_notification_deliveries_updated_at
  before update on public.notification_deliveries
  for each row execute function public.set_updated_at();

-- ------------------------------------------------------------------------------
-- Table: push_subscriptions
-- Web Push API subscriptions scoped per authenticated user device.
-- ------------------------------------------------------------------------------
create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  user_agent text,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_push_subscriptions_owner
  on public.push_subscriptions (owner_id);

drop trigger if exists trg_push_subscriptions_updated_at on public.push_subscriptions;
create trigger trg_push_subscriptions_updated_at
  before update on public.push_subscriptions
  for each row execute function public.set_updated_at();

-- ==============================================================================
-- Atomic RPC Functions
-- ==============================================================================

-- 1) Atomically consume a webhook nonce (service_role only).
-- Returns true if the nonce is fresh and recorded; false if it was replayed.
create or replace function public.consume_webhook_nonce(
  p_runner_id text,
  p_nonce text,
  p_ttl_seconds integer default 900
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := timezone('utc', now());
  v_inserted integer := 0;
begin
  -- Opportunistic bounded cleanup of expired nonces
  delete from public.webhook_nonces
  where (runner_id, nonce) in (
    select runner_id, nonce
    from public.webhook_nonces
    where expires_at <= v_now
    limit 200
  );

  insert into public.webhook_nonces (runner_id, nonce, expires_at)
  values (
    p_runner_id,
    p_nonce,
    v_now + make_interval(secs => greatest(60, least(p_ttl_seconds, 86400)))
  )
  on conflict (runner_id, nonce) do nothing;

  get diagnostics v_inserted = row_count;
  return v_inserted = 1;
end;
$$;

revoke all on function public.consume_webhook_nonce(text, text, integer) from public, anon, authenticated;
grant execute on function public.consume_webhook_nonce(text, text, integer) to service_role;

-- 2) Atomically decide an approval request under caller RLS (SECURITY INVOKER).
-- Enforces idempotency, TTL expiration, ownership, and audit event insertion.
create or replace function public.decide_approval_request(
  p_request_id uuid,
  p_decision public.approval_status,
  p_idempotency_key text,
  p_decision_note text default null,
  p_edited_command text default null,
  p_edited_diff_summary text default null
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_now timestamptz := timezone('utc', now());
  v_row public.approval_requests%rowtype;
  v_updated public.approval_requests%rowtype;
begin
  if v_uid is null then
    return jsonb_build_object('outcome', 'unauthorized');
  end if;

  if p_decision not in ('approved', 'rejected', 'edited_approved') then
    return jsonb_build_object('outcome', 'invalid_decision');
  end if;

  if p_idempotency_key is null or char_length(p_idempotency_key) < 8 then
    return jsonb_build_object('outcome', 'invalid_idempotency_key');
  end if;

  -- Lock row for race-free state transition under RLS
  select *
  into v_row
  from public.approval_requests
  where id = p_request_id
    and owner_id = v_uid
  for update;

  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;

  -- Idempotent replay check: same idempotency key returns prior persisted decision
  if v_row.decision_idempotency_key = p_idempotency_key then
    return jsonb_build_object(
      'outcome', 'idempotent_replay',
      'request', to_jsonb(v_row)
    );
  end if;

  -- Already finalized with a different key
  if v_row.status <> 'pending' then
    return jsonb_build_object(
      'outcome', case when v_row.status = 'expired' then 'expired' else 'conflict' end,
      'request', to_jsonb(v_row)
    );
  end if;

  -- Overdue TTL check
  if v_row.expires_at <= v_now then
    update public.approval_requests
    set status = 'expired'
    where id = v_row.id
    returning * into v_updated;

    insert into public.approval_events (request_id, owner_id, event_type, actor_type, actor_id, payload)
    values (
      v_updated.id,
      v_updated.owner_id,
      'approval.expired',
      'system',
      'decide_rpc',
      jsonb_build_object('expiredAt', v_updated.expires_at, 'attemptedDecision', p_decision)
    );

    return jsonb_build_object(
      'outcome', 'expired',
      'request', to_jsonb(v_updated)
    );
  end if;

  -- Perform decision transition
  update public.approval_requests
  set
    status = p_decision,
    decision_note = nullif(btrim(coalesce(p_decision_note, '')), ''),
    edited_command = case
      when p_decision = 'edited_approved' and p_edited_command is not null
        then p_edited_command
      else edited_command
    end,
    edited_diff_summary = case
      when p_decision = 'edited_approved' and p_edited_diff_summary is not null
        then p_edited_diff_summary
      else edited_diff_summary
    end,
    decided_by = v_uid,
    decided_at = v_now,
    decision_idempotency_key = p_idempotency_key
  where id = v_row.id
  returning * into v_updated;

  insert into public.approval_events (request_id, owner_id, event_type, actor_type, actor_id, payload)
  values (
    v_updated.id,
    v_updated.owner_id,
    'approval.' || p_decision::text,
    'user',
    v_uid::text,
    jsonb_build_object(
      'idempotencyKey', p_idempotency_key,
      'decisionNote', v_updated.decision_note,
      'commandEdited', (p_decision = 'edited_approved' and p_edited_command is not null),
      'diffEdited', (p_decision = 'edited_approved' and p_edited_diff_summary is not null)
    )
  );

  return jsonb_build_object(
    'outcome', 'decided',
    'request', to_jsonb(v_updated)
  );
end;
$$;

revoke all on function public.decide_approval_request(uuid, public.approval_status, text, text, text, text) from public, anon;
grant execute on function public.decide_approval_request(uuid, public.approval_status, text, text, text, text) to authenticated;

-- 3) Expire overdue pending approval requests in a bounded batch (service_role only).
create or replace function public.expire_overdue_approvals(p_limit integer default 100)
returns setof public.approval_requests
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := timezone('utc', now());
  v_row public.approval_requests%rowtype;
begin
  for v_row in
    with target as (
      select id
      from public.approval_requests
      where status = 'pending'
        and expires_at <= v_now
      order by expires_at asc
      limit greatest(1, least(p_limit, 500))
      for update skip locked
    )
    update public.approval_requests ar
    set status = 'expired'
    from target
    where ar.id = target.id
    returning ar.*
  loop
    insert into public.approval_events (request_id, owner_id, event_type, actor_type, actor_id, payload)
    values (
      v_row.id,
      v_row.owner_id,
      'approval.expired',
      'system',
      'ttl_sweeper',
      jsonb_build_object('expiredAt', v_row.expires_at)
    );
    return next v_row;
  end loop;
end;
$$;

revoke all on function public.expire_overdue_approvals(integer) from public, anon, authenticated;
grant execute on function public.expire_overdue_approvals(integer) to service_role;

-- ==============================================================================
-- Row-Level Security (RLS) Policies
-- ==============================================================================

alter table public.ide_runners enable row level security;
alter table public.approval_requests enable row level security;
alter table public.approval_events enable row level security;
alter table public.webhook_nonces enable row level security;
alter table public.notification_deliveries enable row level security;
alter table public.push_subscriptions enable row level security;

-- ide_runners: users can view and manage only their own paired runners
drop policy if exists "ide_runners_select_own" on public.ide_runners;
create policy "ide_runners_select_own"
  on public.ide_runners for select
  to authenticated
  using (owner_id = auth.uid());

drop policy if exists "ide_runners_update_own" on public.ide_runners;
create policy "ide_runners_update_own"
  on public.ide_runners for update
  to authenticated
  using (owner_id = auth.uid())
  with check (owner_id = auth.uid());

drop policy if exists "ide_runners_delete_own" on public.ide_runners;
create policy "ide_runners_delete_own"
  on public.ide_runners for delete
  to authenticated
  using (owner_id = auth.uid());

-- Note: INSERT into ide_runners goes through the Express bridge using service_role
-- so signing_secret_encrypted is always encrypted with MASTER_ENCRYPTION_KEY.

-- approval_requests: users can read their own requests and update via decide_approval_request RPC
drop policy if exists "approval_requests_select_own" on public.approval_requests;
create policy "approval_requests_select_own"
  on public.approval_requests for select
  to authenticated
  using (owner_id = auth.uid());

drop policy if exists "approval_requests_update_own_pending" on public.approval_requests;
create policy "approval_requests_update_own_pending"
  on public.approval_requests for update
  to authenticated
  using (owner_id = auth.uid() and status = 'pending')
  with check (
    owner_id = auth.uid()
    and status in ('approved', 'rejected', 'edited_approved', 'expired')
  );

-- approval_events: append-only for owners (read own, insert via RPC for own request)
drop policy if exists "approval_events_select_own" on public.approval_events;
create policy "approval_events_select_own"
  on public.approval_events for select
  to authenticated
  using (owner_id = auth.uid());

drop policy if exists "approval_events_insert_own" on public.approval_events;
create policy "approval_events_insert_own"
  on public.approval_events for insert
  to authenticated
  with check (owner_id = auth.uid());

-- notification_deliveries: read-only for owner
drop policy if exists "notification_deliveries_select_own" on public.notification_deliveries;
create policy "notification_deliveries_select_own"
  on public.notification_deliveries for select
  to authenticated
  using (owner_id = auth.uid());

-- push_subscriptions: full CRUD scoped to owner
drop policy if exists "push_subscriptions_select_own" on public.push_subscriptions;
create policy "push_subscriptions_select_own"
  on public.push_subscriptions for select
  to authenticated
  using (owner_id = auth.uid());

drop policy if exists "push_subscriptions_insert_own" on public.push_subscriptions;
create policy "push_subscriptions_insert_own"
  on public.push_subscriptions for insert
  to authenticated
  with check (owner_id = auth.uid());

drop policy if exists "push_subscriptions_update_own" on public.push_subscriptions;
create policy "push_subscriptions_update_own"
  on public.push_subscriptions for update
  to authenticated
  using (owner_id = auth.uid())
  with check (owner_id = auth.uid());

drop policy if exists "push_subscriptions_delete_own" on public.push_subscriptions;
create policy "push_subscriptions_delete_own"
  on public.push_subscriptions for delete
  to authenticated
  using (owner_id = auth.uid());

-- webhook_nonces: NO policies granted to anon or authenticated (service_role bypasses RLS)

-- ==============================================================================
-- Supabase Realtime Publication
-- ==============================================================================
do $$ begin
  alter publication supabase_realtime add table public.approval_requests;
exception
  when duplicate_object then null;
end $$;

do $$ begin
  alter publication supabase_realtime add table public.approval_events;
exception
  when duplicate_object then null;
end $$;
