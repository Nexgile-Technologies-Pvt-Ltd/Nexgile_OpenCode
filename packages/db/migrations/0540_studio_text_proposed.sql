-- LIB-3 (#2078): shared texts and skills that the organisation proposes for new projects (apps/platform-api/src/studio/texts, docs/agents/shared-texts.md).
--
-- studio_texts: `proposed` says how the agents of a new project read it, `always` (it stands in their instructions) or `when_needed` (they open it).
-- Null: nobody proposes it. Only a text of the audience `everybody` is proposed; apps/platform-api keeps to that. A person decides for each project,
-- and a project that exists already is never changed by it.
--
-- Expand only: one column without a default, which reads as before.
alter table studio_texts add column proposed text;
alter table studio_texts add constraint studio_texts_proposed_check check (proposed in ('always', 'when_needed')) not valid;
alter table studio_texts validate constraint studio_texts_proposed_check;
