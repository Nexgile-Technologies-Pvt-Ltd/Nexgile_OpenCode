-- 0319_happened_at: when the thing happened that began a run, such as the mail of a customer that came in on Saturday and was fetched on Monday.
--
-- Before an answer goes out, its system is asked whether somebody of the company has written to the customer since then, by hand or with another program
-- (docs/agents/observations.md). Without it only what came after the start of the run would count, and a mailbox that was away over the weekend would
-- answer everything a second time. Null: nothing of an outside system began it, or the system did not say when.

alter table starts add column happened_at timestamptz;
