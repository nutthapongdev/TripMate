alter table public.trip_items
  add column latitude double precision,
  add column longitude double precision,
  add constraint trip_item_coordinates check (
    (latitude is null and longitude is null)
    or (kind <> 'expense' and latitude is not null and longitude is not null
      and latitude between -90 and 90 and longitude between -180 and 180)
  );
