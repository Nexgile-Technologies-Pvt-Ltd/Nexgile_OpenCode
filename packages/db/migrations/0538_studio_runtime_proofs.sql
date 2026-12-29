-- SAF-8 (#2040): what in the record of a Runtime proves the rules of a ready set for a law (docs/agents/rules-for-laws.md).
--
-- studio_runtime_areas.proofs: of each kind of event how many the record of the area holds, with the time of the first and of the last one; how many
-- runs have no record any more because its time was over; for how many days it stays; and the newest signed list. Numbers, days and one digest, no
-- text of a case and nobody's name. Null: the Runtime holds no version with such a set, keeps these numbers back, or is older than them.
--
-- Expand only: one column without a default.
alter table studio_runtime_areas add column proofs jsonb check (jsonb_typeof(proofs) = 'object');
