-- 0349_somebody_has_died: "my husband died on 3 December", and the next reminder went to him (#2215). docs/agents/somebody-has-died.md
-- few rows: what people of the areas have to look at in letters, and who has said no. Both are thousands at most, and each check goes through them once.
alter table person_asks drop constraint person_asks_what_check;
alter table person_asks add constraint person_asks_what_check check (what in ('know', 'copy', 'correct', 'delete', 'limit', 'no_sale', 'no_automation', 'explain', 'no_ads', 'died'));
-- Of a letter that says that somebody has died there is no request. Somebody has put whoever it is into the list of those to whom no agent writes, and this is the number there.
alter table person_asks add column said_no int check (said_no > 0);
-- The runs in which no letter of anybody else stood beside it: what they send is because of this one, whatever address they write it to.
alter table person_asks add column alone_in text[] not null default '{}';
alter table person_asks drop constraint person_asks_check;
alter table person_asks add constraint person_asks_check check ((state = 'noted') = (num_nonnulls(request, said_no) = 1) and (said_no is null or what = 'died'));

-- They have died: as `write`, and in other words
alter table said_no drop constraint said_no_what_check;
alter table said_no add constraint said_no_what_check check (what in ('decide', 'write', 'use', 'died'));
