-- #2305: a project can give the branches of its threads names of their own, where a company has a rule for names. Nothing in such a name says that it is a
-- thread's, so the heartbeat names them (`ownBranches`): what a thread pushes and opens starts no task, as before. Kept with what the workspace waits for
-- (apps/platform-api/src/modules/runners/watches.ts); `event` has the name of the branch then.
alter table runner_watches drop constraint runner_watches_kind_check;
alter table runner_watches add constraint runner_watches_kind_check check (kind in ('pull_request', 'github_trigger', 'own_branch'));
alter table runner_watches drop constraint runner_watches_check1;
alter table runner_watches add constraint runner_watches_event_of_kind_check check ((kind <> 'pull_request') = (event is not null));
alter table runner_watches drop constraint runner_watches_event_check;
alter table runner_watches add constraint runner_watches_event_check check (length(event) between 1 and 250);
