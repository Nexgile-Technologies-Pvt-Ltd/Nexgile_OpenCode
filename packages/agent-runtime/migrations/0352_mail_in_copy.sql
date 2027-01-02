-- 0352_mail_in_copy: an email is written to somebody else, and our mailbox stands only in its copy: what it asks for is theirs to do (#2215). docs/agents/only-in-copy.md
-- False also where nobody can say, and where an older version of the program has begun the run.
alter table runs add column mail_in_copy boolean not null default false;       -- of the email that began it, or the one that started it or that it repeats
alter table approvals add column mail_in_copy boolean not null default false;  -- as it was when it was asked
