-- 0310_mail_senders: whoever is asked for a yes reads that nothing proves the sender of the email behind it (#2215). docs/agents/who-sent-it.md
-- 'not_proven' or 'failed'. Null: each sender is proven, or there is no email, or an older version of the program has read it.
alter table runs add column mail_sender text;          -- of the email that began it
alter table observations add column mail_sender text;  -- of those in this answer, the worst
alter table approvals add column mail_sender text;     -- of all behind the request when it was asked, so that everybody who reads it later sees the same
