-- 0348_only_thanks: a customer says "Thank you!" for a case that has its run, and the run waited for somebody who reads that (#2215). Such a letter is counted in `came_again` like all that
-- comes, and these two say that nobody has to read it: from the first of these numbers to the second one, with which the count ends now, all that came says nothing but thanks. When
-- anything else comes, `came_again` is another number than `thanks_to`, so a program of the version before counts right beside this one. docs/agents/only-thanks.md
alter table cases add column thanks_from int;
alter table cases add column thanks_to int;
-- Where the package says that such a letter begins no run (`thanks: nothing`), it is counted here.
alter table triggers add column thanks int not null default 0;
alter table triggers add column thanks_at timestamptz;
