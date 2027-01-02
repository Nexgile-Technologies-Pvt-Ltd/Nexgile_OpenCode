-- 0313_makes_up_for: which action a step or an agent of a run has taken back itself with this one, such as a step that cancels what was booked before another step failed (#2215). An undo of a
-- person stands in `undoes`. Nothing may happen more or less because of it: it says later what of a run that ended in the middle still stands in other systems. It is a number of our own and no
-- personal data, so it stays when the values of the case are deleted. Null for what was done before this migration.
alter table action_attempts add column makes_up_for text;
