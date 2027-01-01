-- ACR-8 (#2463): systems that are no database (Salesforce, SAP, ServiceNow, Microsoft Dynamics) beside the databases that a chat can ask (docs/cloud/data-apps.md).
--
-- data_connections.system: the four of them. max_calls, day_calls: so often such a system is called for one question, and for all questions of the connection in a day (UTC); null for a
--   database, where nobody counts them. calls_on, calls_used: the day that was counted last, and its calls until now. A question takes what it was said to need before it is asked, so those
--   of a program that was stopped stay counted.
--   reading_confirmed_by, reading_confirmed_at: who has looked at the role of the account there and said that it can only read, where the system does not tell it. Gone with another place,
--   account or secret.
--
-- data_questions.calls: so many calls a question took; of one that runs, so many as it was said to need. Null for a database.
--
-- Expand only: a wider check, and new columns that are null or have a default. The release before this one reads no connection of these systems, because nobody can make one in it.
alter table data_connections drop constraint data_connections_system_check;
alter table data_connections add constraint data_connections_system_check
  check (system in ('snowflake', 'bigquery', 'databricks', 'redshift', 'postgresql', 'sqlserver', 'salesforce', 'sap', 'servicenow', 'dynamics')) not valid;
alter table data_connections validate constraint data_connections_system_check;

alter table data_connections
  add column max_calls integer check (max_calls between 1 and 20),
  add column day_calls integer check (day_calls between 1 and 1000000),
  add column calls_on date,
  add column calls_used integer not null default 0 check (calls_used >= 0),
  add column reading_confirmed_by uuid references users (id) on delete set null,
  add column reading_confirmed_at timestamptz;

alter table data_questions add column calls integer check (calls >= 0);
