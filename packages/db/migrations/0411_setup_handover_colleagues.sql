-- A step of the setup in several hands, for longer, and with an answer (apps/platform-api/src/modules/setup-handovers/, docs/cloud/setup.md).
--
-- finished_at, note: the colleague said that they are done, with a word for whoever asked. That ends their access at once: `expires_at`
-- becomes the same moment, so nothing else has to ask whether a step is finished. "7 more days" clears both.
-- ending_told_at: the colleague and whoever asked were told that the last days begin (job `guests.expire`); cleared with 7 more days.
--
-- Expand only: three columns that may be empty.
alter table setup_handovers
  add column finished_at timestamptz,
  add column note text check (length(note) <= 500),
  add column ending_told_at timestamptz;
