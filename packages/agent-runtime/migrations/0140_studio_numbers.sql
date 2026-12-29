-- 0140_studio_numbers: the quality of each day for Studio, and which numbers an administrator keeps back (OBS-5, #2051). docs/agents/connect-studio.md
--
-- What judges say of a day's sample is added to `studio_days` in the transaction that adds it to `quality_days`, so a day that changes is told again
-- as after each run.

alter table studio_days add column judged int not null default 0 check (judged >= 0);
alter table studio_days add column score_sum numeric(24, 12) not null default 0 check (score_sum >= 0); -- of scores from 1 to 5
-- The numbers that were kept back when the days were told last. When the settings say something else, every day is told again
alter table studio_link add column keeps_back text[] not null default '{}';

select set_config('agent_runtime.area_id', '*', true);
insert into studio_days (area_id, day, package, judged, score_sum)
  select area_id, day, package, sum(judged), sum(score_sum) from quality_days where judged > 0 and exists (select 1 from receivers where name = 'studio') group by area_id, day, package order by area_id, day, package
  on conflict (area_id, day, package) do update set judged = excluded.judged, score_sum = excluded.score_sum, version = studio_days.version + 1;
