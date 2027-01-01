-- PRQ-3 (#2317): the automatic review on GitLab, Azure DevOps and Bitbucket (apps/platform-api/src/review, docs/cloud/automatic-review.md).
--
-- review_repositories: heard_at: when the host last told of a pull request of the repository (a webhook; to ten minutes), heard_since: since when it does so
-- without a day of silence. While it does not, the open pull requests are looked at every few minutes: looked_at is the last such look, and open_seen what
-- it saw, `{"<number>": [head, is a draft, changed at]}`; null: nothing yet, and the next look only remembers. missing_right: the right that the
-- credential of the connection lacks, in the host's words, for what (missing_for: a step of the review) and since when; null: nothing is missing as far as we know.
--
-- Expand only: the release before neither reads nor writes these columns.
alter table review_repositories
  add column heard_at timestamptz,
  add column heard_since timestamptz,
  add column looked_at timestamptz,
  add column open_seen jsonb check (jsonb_typeof(open_seen) = 'object' and octet_length(open_seen::text) <= 262144),
  add column missing_right text check (char_length(missing_right) between 1 and 200),
  add column missing_for text check (char_length(missing_for) between 1 and 40),
  add column missing_since timestamptz,
  add constraint review_repositories_missing check ((missing_right is null) = (missing_for is null) and (missing_right is null) = (missing_since is null));
