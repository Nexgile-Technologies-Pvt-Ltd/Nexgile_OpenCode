-- 0325_documents_read: something in a document was wrong from Friday to Monday, and somebody has to know which runs have read it (#2215). Until now that stood in the record of each run,
-- one by one. docs/agents/knowledge-bases.md#something-in-a-document-was-wrong

-- A table of its own: with row security, PostgreSQL uses no index that looks into the list of `observations.documents`. No name of a document is in here, because it can be called like a person.
create table documents_read (
  area_id text not null,
  document text not null check (document ~ '^[0-9a-f]{64}$'), -- SHA-256 of the number that its system gives it, such as `knowledge/refund-rules/late-orders`
  version text not null,                             -- as its system counts
  run_id text not null,
  at timestamptz not null,                           -- when this run has read it first
  primary key (area_id, document, version, run_id),
  foreign key (area_id, run_id) references runs (area_id, id) on delete cascade
);
create index documents_read_run_idx on documents_read (area_id, run_id);

grant select, insert, delete on documents_read to nexgile_agents;
alter table documents_read enable row level security;
alter table documents_read force row level security;
create policy one_area on documents_read
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
create policy who_sees_it on documents_read as restrictive for select
  using (not (case when (select current_setting('agent_runtime.hidden', true) <> '') then hides_run(area_id, run_id) else 0 end = 1));

-- A trigger writes it in the transaction that keeps the read, so an older program beside this one counts as well. A try and a test read for nobody, and often documents of their own.
-- When the values of a run are deleted, its reads lose their documents (0267), and with them goes what stands here.
create function note_documents_read() returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if new.documents is null then
    delete from documents_read where area_id = new.area_id and run_id = new.run_id;
  elsif not exists (select 1 from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id where r.area_id = new.area_id and r.id = new.run_id and (r.is_test or c.is_try)) then
    insert into documents_read (area_id, document, version, run_id, at)
      select distinct new.area_id, encode(sha256(convert_to(page, 'UTF8')), 'hex') as document, left(version, 200) as version, new.run_id, new.at
      from jsonb_to_recordset(new.documents) d (page text, version text) where page is not null and version is not null order by document, version
      on conflict (area_id, document, version, run_id) do nothing;
  end if;
  return null;
end
$$;
create trigger observations_documents_new after insert on observations for each row when (new.documents is not null) execute function note_documents_read();
create trigger observations_documents_gone after update of documents on observations for each row when (new.documents is null and old.documents is not null) execute function note_documents_read();
