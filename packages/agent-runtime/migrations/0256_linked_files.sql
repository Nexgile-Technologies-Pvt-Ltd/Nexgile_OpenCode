-- 0256_linked_files: files that somebody has handed in as a link into a system that the area knows (STP-7, #2175). docs/agents/files.md#a-link-to-a-larger-file
--
-- The row in `files` is as that of every other file. Here stands where it lies, and which version of it was handed in. One that is no larger than the area
-- takes comes in as a copy. A larger one stays there: it has no parts and no key here, and each reading asks the system for the bytes that it needs.

create table linked_files (
  area_id text not null,
  file_id text not null,
  place text not null,                             -- the name in the setting `linkPlaces` of the area
  title text not null,                             -- as the place was called then
  connection text not null,
  path text not null,                              -- below the place, as people read it
  key jsonb not null,                              -- with it the system finds the file again
  version text not null,                           -- of its content. Another one: nobody reads it as this file
  stays boolean not null,                          -- its bytes stay there
  looks_itself boolean not null,                   -- the system looks for viruses, as an administrator has said
  primary key (area_id, file_id),
  foreign key (area_id, file_id) references files (area_id, id) on delete cascade
);

grant select, insert, delete on linked_files to nexgile_agents;

alter table linked_files enable row level security;
alter table linked_files force row level security;
create policy one_area on linked_files
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');

-- Where a file lay goes together with its name and its key, whichever of the many ways it is deleted in.
create function forget_link_of_file() returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  delete from linked_files where area_id = new.area_id and file_id = new.id;
  return null;
end
$$;
create trigger file_link_gone after update of state on files for each row when (new.state = 'gone' and old.state <> 'gone') execute function forget_link_of_file();
