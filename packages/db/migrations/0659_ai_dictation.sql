-- EVR-3 (#2397): where the speech of an organisation's people is turned into text (docs/cloud/dictation.md;
-- apps/platform-api/src/modules/ai-settings/dictation.ts).
--
-- org_ai_policies.dictation: {"kind": "connection", "connection": <slug of a shared connection>}, or {"kind": "browser"}: only in the browser of
-- who speaks. Null: nobody chose, and every connection that can listen may, as before. It has a version of its own, so that an open form of the
-- policies still saves.
--
-- Expand only: columns that the release before this one leaves alone.
alter table org_ai_policies
  add column dictation jsonb check (jsonb_typeof(dictation) = 'object'),
  add column dictation_version integer not null default 0 check (dictation_version >= 0),
  add column dictation_at timestamptz;
