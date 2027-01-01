-- WIS-6 (#2368): whether chats of an organisation can be looked back at (docs/cloud/look-back.md).
--
-- org_ai_policies.allow_look_back: true until an admin turns it off. False: the runners hear of it with the AI settings, count and keep nothing for a
-- look back, and ask no model for one. It counts only while cloud.look_back is on for the organisation.
--
-- Expand only: the release before this one leaves the new column alone, and its saves keep it.
alter table org_ai_policies add column allow_look_back boolean not null default true;
