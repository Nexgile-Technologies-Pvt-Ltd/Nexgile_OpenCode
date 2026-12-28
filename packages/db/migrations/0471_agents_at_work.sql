-- SHL-4 (#1874): an open page of a project hears at once that an agent began, went on, waits for somebody or ended
-- (apps/platform-api/src/specs/agents-at-work, docs/specs/getting-started.md). Five kinds of work are written in some twenty
-- places, so the tables tell it themselves: a notification on `agents_at_work` when the change commits, with the project's id.
-- A chat is its person's own: its notification names that person too, and only their pages hear it. What an automation asks the
-- agent is no private chat. It is a hint without anything of the work: a page reads again what it may see.
--
-- Expand only: a function and triggers that write nothing. Nobody of the release before this one listens on the channel.
create function agents_at_work_changed() returns trigger
language plpgsql set search_path = pg_catalog, public as $$
declare
  v_project uuid;
  v_person uuid;
begin
  case tg_table_name
    when 'work_item_run_steps' then
      select r.project_id into v_project from public.work_item_runs r where r.org_id = new.org_id and r.id = new.run_id;
    when 'automation_runs' then
      select a.project_id into v_project from public.automations a where a.org_id = new.org_id and a.id = new.automation_id;
    when 'spec_agent_chat_messages' then
      select c.project_id, case when c.automation_run_id is null then c.user_id end into v_project, v_person
      from public.spec_agent_chats c where c.org_id = new.org_id and c.id = new.chat_id;
    else
      v_project := new.project_id;
  end case;
  if v_project is not null then
    perform pg_notify('agents_at_work', v_project::text || coalesce(':' || v_person::text, ''));
  end if;
  return null;
end
$$;
revoke all on function agents_at_work_changed() from public;

create trigger work_item_runs_at_work_new after insert on work_item_runs for each row execute function agents_at_work_changed();
create trigger work_item_runs_at_work after update of status, held_by, waits_for, thread_state, pr_url, round on work_item_runs for each row
  when ((old.status, old.held_by, old.waits_for, old.thread_state, old.pr_url, old.round) is distinct from (new.status, new.held_by, new.waits_for, new.thread_state, new.pr_url, new.round))
  execute function agents_at_work_changed();

create trigger work_item_run_steps_at_work_new after insert on work_item_run_steps for each row
  when (new.state <> 'waits') execute function agents_at_work_changed();
create trigger work_item_run_steps_at_work after update of state on work_item_run_steps for each row
  when (old.state is distinct from new.state) execute function agents_at_work_changed();

create trigger automation_runs_at_work_new after insert on automation_runs for each row
  when (new.status <> 'skipped') execute function agents_at_work_changed();
create trigger automation_runs_at_work after update of status, thread_ref on automation_runs for each row
  when ((old.status, old.thread_ref) is distinct from (new.status, new.thread_ref)) execute function agents_at_work_changed();

create trigger recovery_runs_at_work_new after insert on recovery_runs for each row execute function agents_at_work_changed();
create trigger recovery_runs_at_work after update of state, pause on recovery_runs for each row
  when ((old.state, old.pause) is distinct from (new.state, new.pause)) execute function agents_at_work_changed();
create trigger recovery_areas_at_work after update of state on recovery_areas for each row
  when (old.state is distinct from new.state) execute function agents_at_work_changed();

create trigger agent_jobs_at_work_new after insert on agent_jobs for each row
  when (new.source = 'person') execute function agents_at_work_changed();
create trigger agent_jobs_at_work after update of status on agent_jobs for each row
  when (new.source = 'person' and old.status is distinct from new.status) execute function agents_at_work_changed();

create trigger spec_agent_chat_messages_at_work_new after insert on spec_agent_chat_messages for each row
  when (new.role = 'agent') execute function agents_at_work_changed();
create trigger spec_agent_chat_messages_at_work after update of status, steps_seq, todo_seq on spec_agent_chat_messages for each row
  when (new.role = 'agent' and (old.status, old.steps_seq, old.todo_seq) is distinct from (new.status, new.steps_seq, new.todo_seq))
  execute function agents_at_work_changed();
