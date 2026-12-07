create table public.trip_members (
  trip_id uuid not null references public.trips(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (trip_id, user_id)
);

create index trip_members_user_id_idx on public.trip_members (user_id);

create table public.trip_invites (
  trip_id uuid primary key references public.trips(id) on delete cascade,
  token_digest text not null unique check (token_digest ~ '^[a-f0-9]{64}$'),
  expires_at timestamptz not null,
  used_at timestamptz,
  accepted_by uuid references auth.users(id) on delete set null
);

alter table public.trip_members enable row level security;
alter table public.trip_invites enable row level security;
revoke all on public.trip_members, public.trip_invites from public, anon, authenticated;
grant select on public.trip_members to authenticated;

create policy own_trip_memberships on public.trip_members for select to authenticated
  using (user_id = (select auth.uid()));

-- Access to a readable trip also grants access to its itinerary and other items.
create policy member_read_trips on public.trips for select to authenticated using (
  exists (select 1 from public.trip_members where trip_members.trip_id = trips.id)
);
create policy member_edit_trips on public.trips for update to authenticated using (
  exists (select 1 from public.trip_members where trip_members.trip_id = trips.id)
) with check (
  exists (select 1 from public.trip_members where trip_members.trip_id = trips.id)
);

revoke update on public.trips from authenticated;
grant update (title, destination, start_date, end_date, currency) on public.trips to authenticated;

drop policy own_trip_items on public.trip_items;
create policy accessible_trip_items on public.trip_items for all to authenticated
  using (exists (select 1 from public.trips where trips.id = trip_items.trip_id))
  with check (exists (select 1 from public.trips where trips.id = trip_items.trip_id));

create function public.trip_sharing(p_trip uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.trips where id = p_trip and owner_id = auth.uid()) then
    raise insufficient_privilege using message = 'trip_owner_required';
  end if;
  return jsonb_build_object(
    'members', coalesce((
      select jsonb_agg(jsonb_build_object('id', m.user_id, 'email', u.email) order by m.joined_at)
      from public.trip_members m join auth.users u on u.id = m.user_id where m.trip_id = p_trip
    ), '[]'::jsonb),
    'invite_expires_at', (
      select expires_at from public.trip_invites
      where trip_id = p_trip and used_at is null and expires_at > now()
    )
  );
end;
$$;

create function public.trip_invite_create(p_trip uuid, p_digest text) returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare expiry timestamptz;
begin
  if not exists (select 1 from public.trips where id = p_trip and owner_id = auth.uid()) then
    raise insufficient_privilege using message = 'trip_owner_required';
  end if;
  insert into public.trip_invites as invite (trip_id, token_digest, expires_at)
    values (p_trip, p_digest, now() + interval '7 days')
    on conflict (trip_id) do update set token_digest = excluded.token_digest,
      expires_at = excluded.expires_at, used_at = null, accepted_by = null
    where invite.used_at is not null or invite.expires_at <= now()
    returning invite.expires_at into expiry;
  if not found then raise exception 'invite_pending'; end if;
  return expiry;
end;
$$;

create function public.trip_invite_accept(p_digest text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  member_id uuid := auth.uid();
  invitation public.trip_invites%rowtype;
  is_member boolean;
begin
  if member_id is null then raise insufficient_privilege; end if;
  select * into invitation from public.trip_invites where token_digest = p_digest for update;
  if not found then raise exception 'invite_unavailable'; end if;

  is_member := exists (
    select 1 from public.trip_members where trip_id = invitation.trip_id and user_id = member_id
  );
  if invitation.used_at is not null then
    if invitation.accepted_by = member_id and is_member then return invitation.trip_id; end if;
    raise exception 'invite_unavailable';
  end if;
  if invitation.expires_at <= now() then raise exception 'invite_unavailable'; end if;
  if is_member or exists (
    select 1 from public.trips where id = invitation.trip_id and owner_id = member_id
  ) then return invitation.trip_id; end if;

  insert into public.trip_members (trip_id, user_id) values (invitation.trip_id, member_id);
  update public.trip_invites set used_at = now(), accepted_by = member_id where trip_id = invitation.trip_id;
  return invitation.trip_id;
end;
$$;

create function public.trip_invite_revoke(p_trip uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.trips where id = p_trip and owner_id = auth.uid()) then
    raise insufficient_privilege using message = 'trip_owner_required';
  end if;
  delete from public.trip_invites where trip_id = p_trip and used_at is null;
end;
$$;

create function public.trip_member_remove(p_trip uuid, p_member uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.trips where id = p_trip and owner_id = auth.uid()) then
    raise insufficient_privilege using message = 'trip_owner_required';
  end if;
  delete from public.trip_members where trip_id = p_trip and user_id = p_member;
end;
$$;

revoke execute on function public.trip_sharing(uuid), public.trip_invite_create(uuid, text),
  public.trip_invite_accept(text), public.trip_invite_revoke(uuid), public.trip_member_remove(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.trip_sharing(uuid), public.trip_invite_create(uuid, text),
  public.trip_invite_accept(text), public.trip_invite_revoke(uuid), public.trip_member_remove(uuid, uuid)
  to authenticated;
