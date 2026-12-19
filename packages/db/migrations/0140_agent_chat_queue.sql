-- AGT-9: a person's message sent while an Ask the agent answer streams (apps/platform-api/src/specs/agent-chat/queue.ts).
--
-- - spec_agent_chat_messages.status: a person's message may also be `queued` (it waits for the answer that streams,
--   then starts its own turn and is `done`), `steering` (for a moment, while the runner is asked to deliver it into the
--   running answer) or `failed` (its turn could not start when the answer ended: `error_code` says why). An answer's
--   statuses are unchanged.
-- - delivery: `queue` or `steer`, on a person's message sent while an answer streamed; null on any other.
-- - steered_into: the answer whose turn read a steer (a message of the same chat); null otherwise.
-- - queued_at: when such a message was sent; `created_at` becomes the time its turn started, so the chat stays in order.
-- - A partial index finds a chat's waiting messages, oldest first.
--
-- New nullable columns, and checks that allow more than before, added `not valid` and validated afterwards. The release
-- before this one never writes the new values; it would read a waiting message as an unknown status, so a chat with
-- one waiting answers 500 to that release until its answer ends (only while both run, during the deploy).
alter table spec_agent_chat_messages add column if not exists delivery text;
alter table spec_agent_chat_messages add column if not exists steered_into uuid;
alter table spec_agent_chat_messages add column if not exists queued_at timestamptz;

alter table spec_agent_chat_messages drop constraint if exists spec_agent_chat_messages_delivery_check;
alter table spec_agent_chat_messages add constraint spec_agent_chat_messages_delivery_check
  check (delivery is null or (role = 'person' and delivery in ('queue', 'steer') and queued_at is not null)) not valid;
alter table spec_agent_chat_messages validate constraint spec_agent_chat_messages_delivery_check;

alter table spec_agent_chat_messages drop constraint if exists spec_agent_chat_messages_steered_into_check;
alter table spec_agent_chat_messages add constraint spec_agent_chat_messages_steered_into_check
  check (steered_into is null or (role = 'person' and delivery = 'steer' and status = 'done')) not valid;
alter table spec_agent_chat_messages validate constraint spec_agent_chat_messages_steered_into_check;

-- the statuses: an answer's four, and a person's message's own (`queued` and `steering` only with a delivery)
alter table spec_agent_chat_messages drop constraint if exists spec_agent_chat_messages_status_check;
alter table spec_agent_chat_messages add constraint spec_agent_chat_messages_status_check
  check (status in ('streaming', 'done', 'failed', 'canceled', 'queued', 'steering')) not valid;
alter table spec_agent_chat_messages validate constraint spec_agent_chat_messages_status_check;

alter table spec_agent_chat_messages drop constraint if exists spec_agent_chat_messages_check;
alter table spec_agent_chat_messages drop constraint if exists spec_agent_chat_messages_person_check;
alter table spec_agent_chat_messages add constraint spec_agent_chat_messages_person_check
  check (
    role = 'agent'
    or (
      max_cost_usd is null and cost_usd is null
      and (status = 'done' or (delivery is not null and status in ('queued', 'steering', 'failed')))
    )
  ) not valid;
alter table spec_agent_chat_messages validate constraint spec_agent_chat_messages_person_check;
alter table spec_agent_chat_messages drop constraint if exists spec_agent_chat_messages_agent_status_check;
alter table spec_agent_chat_messages add constraint spec_agent_chat_messages_agent_status_check
  check (role = 'person' or status in ('streaming', 'done', 'failed', 'canceled')) not valid;
alter table spec_agent_chat_messages validate constraint spec_agent_chat_messages_agent_status_check;

create index if not exists spec_agent_chat_messages_waiting_idx
  on spec_agent_chat_messages (org_id, chat_id, queued_at, id) where status in ('queued', 'steering');
