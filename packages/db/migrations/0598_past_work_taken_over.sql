-- PAS-2 (#2269): people correct the past work of a project and take it over: its phases and finished items become phases and work
-- items with the state Done, with their real days and the mark `from_past` (apps/platform-api/src/specs/past-work/taking-over.ts).
--
-- * `work_items.from_past`, `spec_project_phases.from_past`: not planned and done here, but taken over from the history of the code.
--   They look different everywhere, are folded away on the board and in lists, and count in no speed and no result.
-- * `past_work_items`: `version` rises with each correction, so that two people never overwrite each other in silence; `corrected_at`:
--   a person changed it, and no later reading does; `taken_out_at`: a person wants it nowhere; `taken_over_at` and `work_item_id`: it
--   is a work item now. `taken_over_at` without `work_item_id`: somebody deleted that item, and it is not made again.
-- * `past_work_phases`: the same; `made_phase_id` is the project's phase that was made of it.
--
-- Expand only: columns with a default, or empty, that nothing before this release reads. Their indexes are in the next file.
alter table work_items add column if not exists from_past boolean not null default false;
alter table spec_project_phases add column if not exists from_past boolean not null default false;

alter table past_work_phases add column if not exists version integer not null default 1 check (version >= 1);
alter table past_work_phases add column if not exists corrected_at timestamptz;
alter table past_work_phases add column if not exists made_phase_id uuid;
alter table past_work_phases add constraint past_work_phases_made_fkey
  foreign key (org_id, made_phase_id) references spec_project_phases (org_id, id) on delete set null (made_phase_id) not valid;
alter table past_work_phases validate constraint past_work_phases_made_fkey;

alter table past_work_items add column if not exists version integer not null default 1 check (version >= 1);
alter table past_work_items add column if not exists corrected_at timestamptz;
alter table past_work_items add column if not exists taken_out_at timestamptz;
alter table past_work_items add column if not exists taken_over_at timestamptz;
alter table past_work_items add column if not exists work_item_id uuid;
alter table past_work_items add constraint past_work_items_work_item_fkey
  foreign key (org_id, work_item_id) references work_items (org_id, id) on delete set null (work_item_id) not valid;
alter table past_work_items validate constraint past_work_items_work_item_fkey;

-- Somebody works on it again: from then on it is work of today, whoever or whatever changed its state.
create function work_items_past_again() returns trigger
language plpgsql set search_path = pg_catalog, public as $$
begin
  new.from_past := false;
  return new;
end
$$;
create trigger work_items_past_again before update of status on work_items
  for each row when (new.from_past and new.status not in ('done', 'canceled')) execute function work_items_past_again();
