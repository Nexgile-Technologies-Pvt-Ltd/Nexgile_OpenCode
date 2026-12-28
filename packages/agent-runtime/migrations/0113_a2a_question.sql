-- 0113_a2a_question: which question of another agent was the last one (OPN-3, #2059). Many agents show it until their first step with our answer is
-- done, and by this mark it is not taken for a new one. It is a digest, without a word of the question.

alter table a2a_talks add column question text;
