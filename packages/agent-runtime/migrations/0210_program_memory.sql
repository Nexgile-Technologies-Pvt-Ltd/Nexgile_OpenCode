-- 0210_program_memory: a program keeps, finds and changes what agents remember (REM-4, #2168). docs/agents/memory.md
--
-- What a program writes belongs to a person, a customer, a case or the area, and to no single agent. Its memory has an empty `package` and an empty
-- `agent`, and `field` is `@` with the kind of the owner: no field of an input can have this name. Every agent of the area that works on the same
-- one reads it.

-- A program wrote this version, with this access key. Both and the next two are null for what an agent or a person wrote
alter table agent_memory_entries add column access_key text;
alter table agent_memory_entries add column source text check (length(source) between 1 and 60); -- where the program has it from, such as CRM. A correction by a person keeps it
alter table agent_memory_entries add column said_at timestamptz;    -- since when it is so there, as the program says
alter table agent_memory_entries add column kind text check (length(kind) between 1 and 60); -- such as agreement. Null: nobody has said one
alter table agent_memory_entries drop constraint agent_memory_entries_check1;
alter table agent_memory_entries add constraint agent_memory_entries_writer_check check (num_nonnulls(person, run_id, access_key) = 1 and (access_key is null or source is not null)) not valid;

-- The same owner in the fields of inputs that name this kind, when the area hides the value: its digest is another one in each field. [{ "field", "subject" }]
alter table agent_memories add column same_as jsonb;

-- What programs have sent, by the key that the program itself has for it: so the same thing sent twice is one entry. The row stays after somebody has
-- deleted the entry, without the names, until the entry would have gone by itself: so what a person deleted does not come back with the next sending.
create table agent_memory_sent (
  area_id text not null references areas (id),
  key_digest text not null,                        -- of the source and the key of the program, with a key of the Runtime
  source text,                                     -- both null once the entry is deleted
  program_key text,
  memory_id text,                                  -- which entry it is
  number int,
  said text not null,                              -- the digest of what the program has sent last, with a key of the Runtime
  until timestamptz not null,
  primary key (area_id, key_digest),
  unique (area_id, memory_id, number),
  check (num_nonnulls(source, program_key, memory_id, number) in (0, 4))
);
create index agent_memory_sent_until_idx on agent_memory_sent (area_id, until);

create function note_sent_deleted() returns trigger language plpgsql as $$
begin
  update agent_memory_sent s set source = null, program_key = null, memory_id = null, number = null from gone g
    where s.area_id = g.area_id and s.memory_id = g.memory_id and s.number = g.number;
  return null;
end
$$;
create trigger memory_sent_deleted after delete on agent_memory_state referencing old table as gone for each statement execute function note_sent_deleted();

-- What a program has sent waits for a person where the area wants it so. `request_key` is then the key of the program, and there is no run and no case
alter table agent_memory_proposals alter column run_id drop not null;
alter table agent_memory_proposals alter column case_id drop not null;
alter table agent_memory_proposals add column access_key text;
alter table agent_memory_proposals add column source text check (length(source) between 1 and 60);
alter table agent_memory_proposals add column said_at timestamptz;
alter table agent_memory_proposals add column key_digest text;
alter table agent_memory_proposals drop constraint agent_memory_proposals_text_check;
alter table agent_memory_proposals add constraint agent_memory_proposals_text_check check (length(text) between 1 and case when access_key is null then 500 else 2000 end) not valid;
alter table agent_memory_proposals drop constraint agent_memory_proposals_check2;
alter table agent_memory_proposals add constraint agent_memory_proposals_check2 check (
  (decision is null) = (text is not null) and (decision is null) = (kind is not null) and (decision is null) = (place is not null)
  and (decision is null and access_key is null) = (sentence is not null)
) not valid;
alter table agent_memory_proposals add constraint agent_memory_proposals_writer_check check (
  num_nonnulls(run_id, access_key) = 1 and num_nonnulls(case_id, access_key) = 1 and num_nonnulls(access_key, source, key_digest) in (0, 3)
) not valid;

-- Whoever does not want that anything more is remembered about them. The values are those by which they were found when they said so
create table memory_objections (
  area_id text not null references areas (id),
  person_id text not null,
  field text not null,                             -- as in agent_memories
  subject text not null,
  any_case boolean not null,                       -- an email address: capital letters make no difference
  at timestamptz not null,
  primary key (area_id, person_id, field, subject)
);
create index memory_objections_subject_idx on memory_objections (area_id, field, lower(subject collate "C"));

-- A key that can read and write what is remembered about some kinds of owners, and do nothing else: { "read": ["customer"], "write": ["customer"] }
alter table access_keys drop constraint access_keys_role_check;
alter table access_keys add constraint access_keys_role_check check (role in ('builder', 'approver', 'operator', 'auditor', 'administrator', 'worker', 'agent', 'caller', 'costs', 'memory'));
alter table access_keys add column memory jsonb;
alter table access_keys add constraint access_keys_memory_check check ((role = 'memory') = (memory is not null));

grant select, insert, update, delete on agent_memory_sent to nexgile_agents;
grant select, insert, update, delete on memory_objections to nexgile_agents;

alter table agent_memory_sent enable row level security;
alter table agent_memory_sent force row level security;
create policy one_area on agent_memory_sent
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table memory_objections enable row level security;
alter table memory_objections force row level security;
create policy one_area on memory_objections
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
