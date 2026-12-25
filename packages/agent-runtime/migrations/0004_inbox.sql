-- 0004_inbox: approvals, questions and the emails about them (GTW-4, #1381), on top of the tables of 0001_start.
-- packages/agent-runtime/src/people uses them, through src/store/inbox.ts.

-- A package names its own roles beside the five of the Runtime: `approval.by: role:finance-lead`. They stand in the same
-- list, given by a group of the sign-in service or by hand.
alter table area_roles drop constraint area_roles_role_check;
alter table area_roles add constraint area_roles_role_check check (role ~ '^[a-z0-9][a-z0-9-]{0,63}$');

-- ---------------------------------------------------------------------------------------------------------------------
-- Approvals. `request` holds the whole request, a large one in the object store. The columns beside it are what a list,
-- the clockwork and a decision need without reading it.
alter table approvals alter column request drop not null;
alter table approvals
  add column request_digest text,
  add column request_size bigint,
  add column title text not null default '',
  add column rule text not null default '',         -- what asks for the approval
  add column effect text not null default 'final' check (effect in ('reversible', 'compensated', 'final')),
  add column amount text,                           -- decimal text, as the package wrote it
  add column currency text,
  add column not_by text[] not null default '{}',   -- who started it, or in whose name it happens
  add column own_allowed text,                      -- the package lets those of `not_by` approve it, for this reason
  add column wanted_by text[] not null default '{}', -- said no before and wanted exactly this: they never approve it
  add column remind_stand_in_at timestamptz,
  add column last_step text check (last_step in ('remind', 'stand_in', 'remind_stand_in', 'end')), -- of the clockwork
  add column next_at timestamptz,                   -- when the clockwork looks again
  add column handed_over_by text,                   -- gave it to the stand-in before the deadline
  add column ended_reason text,
  add column used_at timestamptz,
  add column signal_due boolean not null default false, -- the run has not heard yet how it ended
  add constraint approvals_request_check check ((request is null) = (request_digest is not null) and (request_digest is null) = (request_size is null)),
  add constraint approvals_next_check check ((state = 'open') = (next_at is not null));

-- A step can ask for one thing, then for another, and then for the first again. Then the people are asked again too, so
-- there can be more than one row for a request, but only one that is open: also when two workers ask at the same moment.
drop index approvals_request_idx;
create index approvals_request_idx on approvals (area_id, run_id, request_key);
create unique index approvals_one_open_idx on approvals (area_id, run_id, digest) where state in ('open', 'given');
drop index approvals_due_idx;
create index approvals_next_idx on approvals (area_id, next_at) where next_at is not null;
create index approvals_signal_idx on approvals (area_id, ended_at) where signal_due;
drop index approvals_open_idx;
create index approvals_role_idx on approvals (area_id, role, due_at, id) where state = 'open';
create index approvals_stand_in_idx on approvals (area_id, stand_in_role, due_at, id) where state = 'open' and stand_in_asked_at is not null;

-- ---------------------------------------------------------------------------------------------------------------------
-- Questions of a step, and those that an approver asks back.
alter table questions alter column request drop not null;
alter table questions alter column role drop not null;
alter table questions
  add column request_digest text,
  add column request_size bigint,
  add column title text not null default '',
  add column about_approval text,                   -- an approver asked back
  add column asked_by text references people (id),
  add column to_people text[],                      -- asked in place of a role, when an approver asks back
  add column remind_stand_in_at timestamptz,
  add column last_step text check (last_step in ('remind', 'stand_in', 'remind_stand_in', 'end')),
  add column next_at timestamptz,
  add column ended_reason text,
  add column signal_due boolean not null default false,
  add constraint questions_request_check check ((request is null) = (request_digest is not null) and (request_digest is null) = (request_size is null)),
  add constraint questions_next_check check ((state = 'open') = (next_at is not null)),
  add constraint questions_to_check check ((role is null) = (to_people is not null)),
  add constraint questions_about_check check ((about_approval is null) = (asked_by is null)),
  add constraint questions_about_fkey foreign key (area_id, about_approval) references approvals (area_id, id);
create index questions_next_idx on questions (area_id, next_at) where next_at is not null;
create index questions_signal_idx on questions (area_id, ended_at) where signal_due;
create index questions_about_idx on questions (area_id, about_approval, created_at) where about_approval is not null;
drop index questions_open_idx;
create index questions_role_idx on questions (area_id, role, due_at, id) where state = 'open';

-- ---------------------------------------------------------------------------------------------------------------------
-- What the auditor needs beside who and when: with which role, why the own request was allowed, and the text on the page.
alter table decisions
  add column role text,
  add column own_reason text,
  add column saw text not null default '',
  add constraint decisions_no_check check (answer <> 'no' or reason is not null),
  add constraint decisions_wanted_check check (wanted is null or answer = 'no');
create index decisions_approval_idx on decisions (area_id, approval_id, at) where approval_id is not null;

-- ---------------------------------------------------------------------------------------------------------------------
-- A file in the answer to a question. Its bytes lie in the object store, under the digest.
create table question_files (
  area_id text not null,
  id text not null,
  question_id text not null,
  person_id text not null references people (id),
  field text not null,
  name text not null check (length(name) between 1 and 200),
  type text not null,
  digest text not null check (digest ~ '^[0-9a-f]{64}$'),
  size bigint not null check (size > 0),
  added_at timestamptz not null,
  primary key (area_id, id),
  foreign key (area_id, question_id) references questions (area_id, id)
);
create index question_files_question_idx on question_files (area_id, question_id, person_id);

-- Who has to hear by email that something waits. No text is here: the email says only that, and where.
create table notices (
  area_id text not null references areas (id),
  id text not null,
  person_id text not null references people (id) on delete cascade,
  about text not null check (about in ('approval', 'question')),
  about_id text not null,
  kind text not null check (kind in ('asked', 'remind', 'stand_in', 'answered', 'nobody', 'nobody_else')),
  created_at timestamptz not null,
  next_at timestamptz,                              -- the next try; null when it is done
  tries int not null default 0 check (tries >= 0),
  ended_at timestamptz,
  result text check (result in ('sent', 'not_needed', 'no_address', 'refused', 'given_up')),
  primary key (area_id, id),
  unique (area_id, about_id, person_id, kind),
  check ((ended_at is null) = (result is null) and (ended_at is null) = (next_at is not null))
);
create index notices_next_idx on notices (area_id, next_at) where next_at is not null;
create index notices_sent_idx on notices (area_id, person_id, ended_at) where result = 'sent';

-- An email goes when it is old, so do its rows; a file that no answer uses goes with its question.
grant select, insert, update, delete on notices to nexgile_agents;
grant select, insert, delete on question_files to nexgile_agents;

do $$
declare
  t text;
begin
  foreach t in array array['question_files', 'notices'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format($policy$
      create policy one_area on %I
        using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
        with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
    $policy$, t);
  end loop;
end $$;
