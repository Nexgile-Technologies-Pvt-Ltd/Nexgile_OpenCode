-- What a person mostly does, which they say once at their first sign-in and can change in their account. It decides what their
-- home page shows first and gives no rights. Null: they have not said.
alter table users add column work_area text check (work_area in ('product', 'engineering', 'operations', 'it'));
