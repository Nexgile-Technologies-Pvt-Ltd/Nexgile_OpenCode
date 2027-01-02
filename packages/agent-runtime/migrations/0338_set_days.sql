-- 0338_set_days: "if we do not hear from you by 12 January, we hand it to our lawyer", and the answer waited for a yes until the 15th (#2215). So the day that a letter sets us stands beside
-- what we have promised ourselves: both are a day that somebody outside counts on. docs/agents/promises.md
alter table promises add column from_them boolean not null default false;  -- they have set the day, and `run_id` is the run that has read it
alter table promises add column in_talk boolean not null default false;    -- and they have said so to an agent, in the conversation of this case
alter table promises add column is_last boolean not null default false;    -- and they say what happens otherwise
alter table promises add column answered_at timestamptz;                   -- it was answered in a conversation, where no action says so
alter table promises drop constraint promises_what_check;
alter table promises add constraint promises_what_check check (what in ('answer', 'money', 'send', 'do') or (what = 'offer' and from_them));
alter table promises add constraint promises_of_them check (from_them or not (is_last or in_talk));
