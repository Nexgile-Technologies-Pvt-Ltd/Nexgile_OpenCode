-- 0158_drawn_files: of a picture that a model has made for an agent, which model it was, and how wide and high the picture is (FIL-6, #2027). Null: every
-- other file. docs/agents/pictures.md
alter table files add column drawn jsonb;
