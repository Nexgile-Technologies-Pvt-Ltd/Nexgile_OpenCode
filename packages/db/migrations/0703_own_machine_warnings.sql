-- MCH-10 (#2335): when the people who look after an organisation's own machines were told that a machine is away (for ten minutes), that its disk is nearly full
-- (over 85 %), or that its program is too old (docs/cloud/own-machines.md, "When something is wrong"), so that each is said once. Null: not, or it is right again.
--
-- Expand only: three columns without a default.
alter table own_machines add column told_away_at timestamptz;
alter table own_machines add column told_disk_at timestamptz;
alter table own_machines add column told_outdated_at timestamptz;
