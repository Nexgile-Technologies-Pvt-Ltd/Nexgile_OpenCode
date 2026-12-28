-- 0132_model_test_lines: what each question of the last test of a model brought (CNX-2, #2010): it answers, it calls a tool, it answers in a shape, it sends
-- its words while it writes them, it reads a picture. The program itself asks the first two alone, so the others stay as a person has seen them last.

alter table model_tests add column lines jsonb not null default '{}';
