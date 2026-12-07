create table public.trips (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 100),
  destination text not null default '' check (char_length(destination) <= 120),
  start_date date not null,
  end_date date not null,
  currency text not null default 'THB' check (currency ~ '^[A-Z]{3}$'),
  created_at timestamptz not null default now(),
  constraint trip_date_range check (end_date - start_date between 0 and 365)
);

create index trips_owner_id_idx on public.trips (owner_id);

create table public.trip_items (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  kind text not null check (kind in ('plan', 'wish', 'food', 'expense')),
  title text not null check (char_length(btrim(title)) between 1 and 160),
  day date,
  time time(0) without time zone,
  note text not null default '' check (char_length(note) <= 2000),
  link text not null default '' check (char_length(link) <= 1000 and (link = '' or link ~* '^https?://')),
  amount_cents bigint,
  currency text,
  paid_by text not null default '' check (char_length(paid_by) <= 100),
  created_at timestamptz not null default now(),
  constraint trip_item_fields check (
    (kind = 'plan' and day is not null and amount_cents is null and currency is null and paid_by = '')
    or (kind in ('wish', 'food') and day is null and time is null and amount_cents is null and currency is null and paid_by = '')
    or (kind = 'expense' and day is not null and time is null and amount_cents is not null
      and amount_cents between 1 and 99999999999 and currency is not null and currency ~ '^[A-Z]{3}$'
      and char_length(btrim(paid_by)) > 0)
  )
);

create index trip_items_trip_id_idx on public.trip_items (trip_id);

alter table public.trips enable row level security;
alter table public.trip_items enable row level security;
revoke all on public.trips, public.trip_items from anon, authenticated;
grant select, insert, update, delete on public.trips, public.trip_items to authenticated;

create policy own_trips on public.trips for all to authenticated
  using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);

create policy own_trip_items on public.trip_items for all to authenticated
  using (exists (
    select 1 from public.trips
    where trips.id = trip_items.trip_id and trips.owner_id = (select auth.uid())
  ))
  with check (exists (
    select 1 from public.trips
    where trips.id = trip_items.trip_id and trips.owner_id = (select auth.uid())
  ));

create function public.check_trip_item_day() returns trigger
language plpgsql set search_path = '' as $$
declare trip_start date; trip_end date;
begin
  if new.day is null then return new; end if;
  select start_date, end_date into trip_start, trip_end from public.trips
    where id = new.trip_id for share;
  if not found or new.day not between trip_start and trip_end then
    raise check_violation using message = 'item_outside_trip_dates';
  end if;
  return new;
end;
$$;

create trigger validate_trip_item_day before insert or update of day, trip_id
  on public.trip_items for each row execute function public.check_trip_item_day();

create function public.check_trip_date_change() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (new.start_date, new.end_date) is distinct from (old.start_date, old.end_date)
    and exists (
      select 1 from public.trip_items
      where trip_id = old.id and day not between new.start_date and new.end_date
    ) then
    raise check_violation using message = 'trip_dates_exclude_items';
  end if;
  return new;
end;
$$;

create trigger validate_trip_date_change before update of start_date, end_date
  on public.trips for each row execute function public.check_trip_date_change();
