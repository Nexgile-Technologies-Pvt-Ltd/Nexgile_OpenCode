-- #1174: what the models of an organisation's own AI server can do and cost, by model id: the tokens of their context and of one
-- answer, whether they read pictures, and their prices (`AiModelDetailsList` of @nexgile/platform-client). Nobody but the
-- organisation knows it; without it every agent took such a model for a small one that costs nothing, so no budget held.
--
-- Expand only: the release before this one leaves the column alone, and its connections keep '{}'.
alter table org_ai_connections add column model_details jsonb not null default '{}'
  check (jsonb_typeof(model_details) = 'object' and octet_length(model_details::text) <= 65536);
