-- RPO-2.2: a push to a GitLab repository is noticed through a webhook, or by a look at its default branch every 15 minutes.
--
-- head_*: the commit the default branch was at when the platform last heard of it. head_branch is the default branch then,
-- head_source what reported it (the webhook's delivery or the look; null for the first look, which starts nothing), so that a
-- push both of them see is one push. head_checked_at is when: the last look, or the delivery's arrival.
-- push_reported_at: when a webhook last reported a push of this repository, to any branch. For a day after that the
-- repository is not looked at.
-- All are null for a repository nobody looked at, and for GitHub's, whose App reports every push.
alter table repositories
  add column head_branch text,
  add column head_commit text,
  add column head_source text,
  add column head_checked_at timestamptz,
  add column push_reported_at timestamptz;
alter table repositories
  add constraint repositories_head_branch_check check (length(head_branch) between 1 and 255) not valid,
  add constraint repositories_head_commit_check check (head_commit ~ '^([0-9a-f]{40}|[0-9a-f]{64})$') not valid,
  add constraint repositories_head_source_check check (length(head_source) between 1 and 200) not valid;
alter table repositories validate constraint repositories_head_branch_check;
alter table repositories validate constraint repositories_head_commit_check;
alter table repositories validate constraint repositories_head_source_check;
