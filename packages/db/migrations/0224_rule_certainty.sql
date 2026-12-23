-- RUL-2 (#996): whether a rule of a feature was read in the code, concluded by the agent, or confirmed by a person
-- (apps/platform-api/src/specs/rule-certainty.ts, docs/specs/rule-evidence.md).
--
-- The state itself is stored nowhere: it is worked out from what these columns and rows say, in one place, so that every
-- page and every answer counts the same.
--
-- feature_rules.text_key: the SHA-256 of the rule's words where neither spaces nor case count; null for a row that was
-- last read before this release, which is read again before it is counted. confirmed_*: the last confirmation: by whom,
-- when, and the words it was said of (confirmed_key is their key: when text_key is another one, the rule was reworded
-- since, and the confirmation is of an earlier wording). unconfirmed_at: when somebody took one back, so that an old
-- export does not bring it back.
--
-- requirement_sources: a source of the kind `conclusion` is the agent's sentence on why it concluded a rule that no
-- line says; it waits with its suggestion, follows its rule and is exported as every source. wording_key: the key of the
-- rule's words that lines of code or a conclusion were named for; null for one from before this release.
--
-- Expand only: nullable columns, and one more value of a check.
alter table feature_rules add column if not exists text_key text check (text_key ~ '^[0-9a-f]{64}$');
alter table feature_rules add column if not exists confirmed_at timestamptz;
alter table feature_rules add column if not exists confirmed_by uuid references users (id) on delete set null;
alter table feature_rules add column if not exists confirmed_text text check (char_length(confirmed_text) <= 4000);
alter table feature_rules add column if not exists confirmed_key text check (confirmed_key ~ '^[0-9a-f]{64}$');
alter table feature_rules add column if not exists unconfirmed_at timestamptz;
alter table feature_rules add constraint feature_rules_confirmed_whole
  check ((confirmed_at is null) = (confirmed_text is null) and (confirmed_at is null) = (confirmed_key is null) and (confirmed_at is not null or confirmed_by is null)) not valid;
alter table feature_rules validate constraint feature_rules_confirmed_whole;

alter table requirement_sources add column if not exists wording_key text check (wording_key ~ '^[0-9a-f]{64}$');
alter table requirement_sources drop constraint requirement_sources_kind_check;
alter table requirement_sources add constraint requirement_sources_kind_check
  check (kind in ('knowledge', 'web', 'attachment', 'work_item', 'comment', 'statement', 'code', 'open_point', 'conclusion')) not valid;
alter table requirement_sources validate constraint requirement_sources_kind_check;
