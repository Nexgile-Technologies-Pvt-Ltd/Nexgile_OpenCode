-- DOR-8 (#2313): a tracker can show the work of an agent in a place of its own, where a person stops it (Linear's agent sessions,
-- apps/platform-api/src/trackers/linear/talk.ts). ticket_agent_news.kind `stop`: somebody did. ticket_agent_runs.ended_as `told_to`: it
-- ended with that.
--
-- Expand only: the release before this one writes no such row.
alter table ticket_agent_news drop constraint if exists ticket_agent_news_kind_check;
alter table ticket_agent_news add constraint ticket_agent_news_kind_check check (kind in ('assignee', 'status', 'text', 'comment', 'stop')) not valid;
alter table ticket_agent_news validate constraint ticket_agent_news_kind_check;
alter table ticket_agent_runs drop constraint if exists ticket_agent_runs_ended_as_check;
alter table ticket_agent_runs add constraint ticket_agent_runs_ended_as_check check (ended_as in ('taken_away', 'closed', 'gone', 'told_to')) not valid;
alter table ticket_agent_runs validate constraint ticket_agent_runs_ended_as_check;
