-- migrate: no-transaction
-- MCH-12 (#2337): a system is open for a set of rules once, and the way from a set to what is open for it, which goes with the set. Built concurrently so that writes
-- go on during the build, and dropped concurrently first, because a failed build leaves an invalid index and the file runs again from the top.
drop index concurrently if exists relay_system_openings_rule_set;
create unique index concurrently relay_system_openings_rule_set on relay_system_openings (org_id, rule_set_id, system_id) where rule_set_id is not null;
