-- 0021_stop_of_a_release: a stop can cover every run of one release (RTM-6, #1372). `target` is the id of the release in the area.

alter table stops drop constraint stops_covers_check;
alter table stops add constraint stops_covers_check check (covers in ('run', 'agent', 'workflow', 'release', 'tool', 'connection', 'model', 'area', 'runtime'));
alter table stops drop constraint stops_end_check;
alter table stops add constraint stops_end_check check (form = 'pause' or covers in ('run', 'agent', 'workflow', 'release', 'area', 'runtime'));
