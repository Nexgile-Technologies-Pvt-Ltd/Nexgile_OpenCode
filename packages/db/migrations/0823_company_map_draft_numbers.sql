-- DRF-2 (#2447): the numbers that a draft of the company map found where the company counts today (docs/cloud/company-map-drafts.md).
--
-- company_draft_runs.numbers: each number that a run found in a view, a kept answer or a question that people ask again and again, with its places, what became of it, and the try: what it gave
--   for one closed time, and what its place gave for the same. Such a value is one total for a whole month or so, and no row. It is kept only when whoever started the run sees all rows of every
--   table in it, it is shown only to people of whom the same is true, and it goes with the run. Nothing of it stands in an entry of the map.
-- company_draft_questions.asks: which_number, several places count something of the same name in different ways. limit: a number has a limit that nobody has written down.
--
-- Expand only: a column with a default, and a check that lets in more than before.
alter table company_draft_runs add column numbers jsonb not null default '[]'::jsonb check (jsonb_typeof(numbers) = 'array');
alter table company_draft_questions drop constraint company_draft_questions_asks_check;
alter table company_draft_questions add constraint company_draft_questions_asks_check check (asks in ('which_table', 'agent', 'which_number', 'limit')) not valid;
alter table company_draft_questions validate constraint company_draft_questions_asks_check;
