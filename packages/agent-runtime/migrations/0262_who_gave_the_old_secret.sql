-- 0262_who_gave_the_old_secret: who has given the value of a secret that still goes on beside the new one (END-3, #2213).
--
-- Whoever leads a named secret to another system without a second administrator has to have given all that goes there. That is also the value before,
-- with which a system is asked that refuses the new one. Null: nobody wrote it down, so a second administrator agrees.

alter table secrets add column old_by text;
