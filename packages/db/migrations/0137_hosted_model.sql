-- ACC-5 (#636): Nexgile's own model for the Specs agent (docs/adr/0018-hosted-default-model.md).
--
-- org_ai_policies.hosted_model_enabled: an owner's switch (Settings > AI, "Nexgile's model"); on by default, so an
-- organisation the platform offers the model to (a key is configured and the rollout flag `specs.hosted_model` is on)
-- can use it without setup. Writing it does not raise the policy's own version (the policy form's `expectedVersion`).
--
-- org_ai_settings.hosted_delivered: what the runners of the organisation's Specs agent workspaces were last told about
-- the hosted model: null while it is not in use, else a fingerprint of its settings (never the key: a SHA-256 of a
-- label, the key and the models, cut to 22 characters). A heartbeat that finds another state raises `version`, so
-- running agent workspaces fetch their AI settings again (a flag turned on or off, a new key, other models).
alter table org_ai_policies add column hosted_model_enabled boolean not null default true;
alter table org_ai_settings add column hosted_delivered text check (hosted_delivered is null or length(hosted_delivered) between 1 and 64);
