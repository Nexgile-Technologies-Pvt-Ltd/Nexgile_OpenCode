-- Files of the case that go to a worker with its call (FIL-5, docs/agents/worker-protocol.md#files). Their numbers, as a list: those that may leave,
-- because the gateway has looked into them and a person has agreed where one was asked. Null: nobody has decided. Then each is looked at when the worker asks for it.
alter table worker_calls add column files jsonb check (jsonb_typeof(files) = 'array');
