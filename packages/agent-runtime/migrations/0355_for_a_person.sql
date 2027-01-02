-- 0355_for_a_person: "I have written three times. Please let a person answer me", and the fourth answer came from the agent (#2215). docs/agents/for-a-person.md
-- few rows: what people of the areas have to look at in letters, thousands at most, and each check goes through them once.
alter table person_asks drop constraint person_asks_what_check;
alter table person_asks add constraint person_asks_what_check check (what in ('know', 'copy', 'correct', 'delete', 'limit', 'no_sale', 'no_automation', 'explain', 'no_ads', 'died', 'person'));
-- Of a letter that wants a person there is no request and no entry in another list: `noted` says that a person has answered it.
alter table person_asks drop constraint person_asks_check;
alter table person_asks add constraint person_asks_check check (case when what = 'person' then num_nonnulls(request, said_no) = 0 else (state = 'noted') = (num_nonnulls(request, said_no) = 1) end and (said_no is null or what = 'died'));
