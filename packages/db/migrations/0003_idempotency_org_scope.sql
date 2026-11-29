-- 0003_idempotency_org_scope: Idempotency-Key namespaces per organisation (PLT-13). The same key sent by one caller
-- to organisation A and to organisation B is two separate requests, each with its own stored answer; within one
-- organisation (or for routes outside the organisation tree, org_scope '') another route or body is still refused.
alter table idempotency_keys add column org_scope text not null default '' check (length(org_scope) <= 100);
alter table idempotency_keys drop constraint idempotency_keys_pkey;
alter table idempotency_keys add primary key (principal_key, org_scope, key);
