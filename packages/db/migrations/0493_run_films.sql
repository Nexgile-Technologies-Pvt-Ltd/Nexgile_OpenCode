-- CWK-5: the film of how the change of a cloud run was tried out (apps/platform-api/src/handoff/films/).
--
-- work_item_run_films: the film of the last try of each round. `time` and `tried_at` say which try it is of (work_item_run_tries).
-- `seconds`, `video_bytes`, `video_sha256`: what the workspace said of its video, null when it could not make one. `video_id` is the
-- stored video; null before it came and once its time is over (the project's `runVideos.days`), then only the pictures are left. `steps`
-- holds what was done and when, for people who cannot see it. `picture_token` is the unguessable part of the address under which a Git
-- host fetches the first picture for a pull request. `upload_id` and `upload_object_id` name the unfinished upload. `no_room`: the
-- storage of the organisation was full. `arrived_at`: nothing more comes.
--
-- work_item_run_film_pictures: what was seen when a result was given, of a line by its number or of something a user would do wrong by
-- its place in the try's `extras`, from 0. `picture_id` is null until it came.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and
-- area_limit policies, indexes starting with org_id. Rows go with their run. Expand only.

create table work_item_run_films (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  run_id uuid not null,
  round int not null check (round between 1 and 100),
  time int not null check (time between 1 and 100),
  tried_at timestamptz not null,
  width int not null check (width between 1 and 10000),
  height int not null check (height between 1 and 10000),
  seconds int check (seconds between 0 and 100000),
  video_bytes int check (video_bytes > 0),
  video_sha256 text check (video_sha256 ~ '^[0-9a-f]{64}$'),
  video_id uuid references objects(id) on delete set null,
  steps jsonb not null default '[]'::jsonb check (jsonb_typeof(steps) = 'array' and octet_length(steps::text) <= 300000),
  picture_token text not null unique check (char_length(picture_token) between 32 and 100),
  upload_id text check (char_length(upload_id) between 1 and 4096),
  upload_object_id uuid,
  no_room boolean not null default false,
  created_at timestamptz not null,
  arrived_at timestamptz,
  unique (org_id, id),
  unique (org_id, run_id, round),
  check ((seconds is null) = (video_bytes is null) and (seconds is null) = (video_sha256 is null)),
  check (upload_id is null or upload_object_id is not null),
  foreign key (org_id, run_id) references work_item_runs (org_id, id) on delete cascade
);
create index work_item_run_films_video_idx on work_item_run_films (video_id) where video_id is not null;
alter table work_item_run_films enable row level security;
alter table work_item_run_films force row level security;
create policy org_isolation on work_item_run_films
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on work_item_run_films as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on work_item_run_films as permissive for select to nexgile_backup using (true);
create policy area_limit on work_item_run_films as restrictive for select to nexgile_app using ((select public.area_open())
  or exists (select 1 from public.work_item_runs r where r.org_id = work_item_run_films.org_id and r.id = work_item_run_films.run_id));

create table work_item_run_film_pictures (
  org_id uuid not null references organizations(id) on delete cascade,
  film_id uuid not null,
  place int not null check (place between 0 and 100),
  line int check (line between 1 and 500),
  extra int check (extra between 0 and 100),
  picture_id uuid references objects(id) on delete set null,
  primary key (org_id, film_id, place),
  check ((line is null) <> (extra is null)),
  foreign key (org_id, film_id) references work_item_run_films (org_id, id) on delete cascade
);
create index work_item_run_film_pictures_picture_idx on work_item_run_film_pictures (picture_id) where picture_id is not null;
alter table work_item_run_film_pictures enable row level security;
alter table work_item_run_film_pictures force row level security;
create policy org_isolation on work_item_run_film_pictures
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on work_item_run_film_pictures as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on work_item_run_film_pictures as permissive for select to nexgile_backup using (true);
create policy area_limit on work_item_run_film_pictures as restrictive for select to nexgile_app using ((select public.area_open())
  or exists (select 1 from public.work_item_run_films f where f.org_id = work_item_run_film_pictures.org_id and f.id = work_item_run_film_pictures.film_id));
