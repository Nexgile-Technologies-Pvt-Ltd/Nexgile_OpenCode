-- 0346_data_elsewhere: "you have sent me the invoice of somebody else", in the middle of a letter about a repair, and nobody heard of it while the 72 hours of the GDPR ran (#2215).
-- It is one more kind of what people have before them at once. docs/agents/danger-in-a-letter.md
alter table danger_reports drop constraint danger_reports_kinds_check;
alter table danger_reports add constraint danger_reports_kinds_check check (cardinality(kinds) > 0 and kinds <@ array['hurt', 'gas', 'fire', 'shock', 'could', 'data']) not valid;
alter table danger_reports validate constraint danger_reports_kinds_check;
