-- QAL-1 (#1954): an application whose messages were not taken, because the address it runs at is not on its sender's list
-- (apps/platform-api/src/feedback/sender-gate.ts, docs/specs/feedback.md#connect). Its people read "Cannot be sent now", and nobody
-- else heard of it.
--
-- feedback_senders: `refused_from`: the web address (origin) that tried last with the sender's right key and is not on its list; never
-- a person's address or an IP address. `refused_at`: when. A person allows the address on the page Connect, or leaves it. Nothing of the
-- message is kept: a browser asks before it sends one.
--
-- Expand only: two nullable columns.

alter table feedback_senders
  add column refused_from text constraint feedback_senders_refused_from_check check (char_length(refused_from) between 1 and 300),
  add column refused_at timestamptz;
alter table feedback_senders add constraint feedback_senders_refused_together check ((refused_from is null) = (refused_at is null)) not valid;
alter table feedback_senders validate constraint feedback_senders_refused_together;
