-- 0023_not_done.sql: whoever said yes hears that the action was not done all the same (GTW-1)
alter table notices drop constraint notices_kind_check;
alter table notices add constraint notices_kind_check check (kind in ('asked', 'remind', 'stand_in', 'answered', 'nobody', 'nobody_else', 'still_stopped', 'not_done'));
