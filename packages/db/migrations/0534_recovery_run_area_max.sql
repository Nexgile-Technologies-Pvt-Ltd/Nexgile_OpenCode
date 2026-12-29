-- QAL-2 (#1955): what one area of a recovery run may cost at most (docs/specs/old-systems.md, "Starting the steps"). Somebody says "Go on by itself up to
-- $2.50". A run may go over its budget by one area, and one area may cost $5 at an installation that says nothing else, so documents were never
-- written for an amount below that. Now the run gets half of such an amount, and each of its areas at most the other half.
--
-- recovery_runs.area_max_usd: the most that one area of this run may cost. Null: what the installation says, as for every run that a person starts.
--
-- Expand only: a new column.

alter table recovery_runs add column area_max_usd numeric(10, 2) check (area_max_usd > 0);
