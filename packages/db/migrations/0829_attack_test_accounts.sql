-- SCN-6 (#2361): the test accounts of the agreement, copied into the run (apps/platform-api/src/security/attack-tests).
--
-- The run takes a copy of the agreement when it begins (allowed_addresses, the pace, the window), so a later change of the agreement never widens a run that is
-- already going. The accounts the owner named were the one part of the agreement the run did not copy: now it does, so the agent is told which test accounts to
-- use, from the agreement as it stood when the run began. The agent is given the names only, never a password. Additive: one nullable column; an older run that has
-- none reaches the agent with no account named, as before.
alter table attack_tests add column accounts text[] not null default '{}' check (cardinality(accounts) <= 10);
