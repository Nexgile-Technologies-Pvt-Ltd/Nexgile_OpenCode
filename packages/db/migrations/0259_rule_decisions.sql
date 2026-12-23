-- RUL-4: what becomes of a rule that looks wrong (apps/platform-api/src/specs/open-points/behaviour.ts,
-- docs/specs/open-points.md). An open point of the kind `behaviour` has the rule of a feature document with its evidence
-- on one side and what somebody else says (the policy, an old spec, an expert) on the others.
--
-- rule_id: the rule (feature_rules); null again once its row is gone. rule_ref, rule_text, rule_key: its id and its words
-- when the point was made, and since a decision those the decision is about (`feature_rules.text_key`). evidence_keys:
-- SHA-256 of the words of each piece of code it rested on then, without spaces and line numbers, so that a run finds the
-- decision while both are unchanged. verdict: `keep` (this is how it stays), `fix` (the code is wrong; `decision` is what
-- is right) or `unknown` (nobody can say yet: the point stays open with an owner and a date). bug_id: the bug of a `fix`,
-- kept when the point is opened again. wording_suggestion_id: the suggestion of the rule's new words, once the bug is
-- resolved.
--
-- Expand only.
alter table open_points
  add column rule_id uuid,
  add column rule_ref text,
  add column rule_text text,
  add column rule_key text,
  add column evidence_keys text[],
  add column verdict text,
  add column bug_id uuid,
  add column wording_suggestion_id uuid;
alter table open_points drop constraint open_points_kind_check;
alter table open_points add constraint open_points_kind_check check (kind in ('contradiction', 'assumption', 'behaviour')) not valid;
alter table open_points validate constraint open_points_kind_check;
alter table open_points add constraint open_points_behaviour_check check (
  (kind = 'behaviour') = (rule_text is not null) and (rule_text is null) = (rule_key is null) and (rule_text is null) = (evidence_keys is null)
  and (kind = 'behaviour' or (rule_id is null and rule_ref is null and verdict is null and bug_id is null and wording_suggestion_id is null))
  and char_length(rule_ref) between 1 and 80 and char_length(rule_text) between 1 and 4000 and rule_key ~ '^[0-9a-f]{64}$'
  and cardinality(evidence_keys) <= 50 and verdict in ('keep', 'fix', 'unknown')
  and (kind <> 'behaviour' or (state = 'decided') = coalesce(verdict in ('keep', 'fix'), false))
) not valid;
alter table open_points validate constraint open_points_behaviour_check;
alter table open_points add constraint open_points_rule_fkey
  foreign key (org_id, rule_id) references feature_rules (org_id, id) on delete set null (rule_id) not valid;
alter table open_points validate constraint open_points_rule_fkey;
alter table open_points add constraint open_points_bug_fkey
  foreign key (org_id, bug_id) references test_bugs (org_id, id) on delete set null (bug_id) not valid;
alter table open_points validate constraint open_points_bug_fkey;
alter table open_points add constraint open_points_wording_suggestion_fkey
  foreign key (org_id, wording_suggestion_id) references spec_suggestions (org_id, id) on delete set null (wording_suggestion_id) not valid;
alter table open_points validate constraint open_points_wording_suggestion_fkey;

-- The lines of a point's history: the three decisions, a bug that was filed for it, and new words that were suggested.
alter table open_point_events drop constraint open_point_events_event_check;
alter table open_point_events add constraint open_point_events_event_check
  check (event in ('created', 'accepted', 'edited', 'assigned', 'due', 'linked', 'unlinked', 'comment', 'decided', 'confirmed', 'wrong', 'dismissed', 'reopened', 'keep', 'fix', 'unknown', 'bug', 'wording')) not valid;
alter table open_point_events validate constraint open_point_events_event_check;
