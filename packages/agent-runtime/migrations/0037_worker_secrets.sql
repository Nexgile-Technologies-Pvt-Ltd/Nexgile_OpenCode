-- 0037_worker_secrets: which secrets went out with a call (ADK-4, #1464). They are taken out of what its worker gives back, also when somebody
-- has changed them since. Sealed as the input is, and gone with the end of the call.
alter table worker_calls add column secrets bytea;
alter table worker_calls add column secrets_key text;
alter table worker_calls add constraint worker_calls_secrets_check check ((secrets is null) = (secrets_key is null));
