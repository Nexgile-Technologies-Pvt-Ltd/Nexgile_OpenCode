-- QAL-1 (#1954): the owners and admins are told when a shared AI connection stopped working (docs/cloud/organisation-ai.md, "When a shared
-- connection fails"), and not with every chat that fails after that.
--
-- org_ai_connections.stop_told: what they were told of last, as `<errors_from_version>:<reason>`, so that a connection with a new key or new
-- settings is told anew. stop_told_at: when. Null: never.
--
-- Expand only: two columns without a default.
alter table org_ai_connections
  add column stop_told text check (length(stop_told) <= 60),
  add column stop_told_at timestamptz;
