-- SEE-5 (#2198): on which days a member was here last (docs/agents/members.md).
--
-- memberships.signed_in_on, signed_in_by: the day on which the last sign-in began with which the person opened this organisation, and how they signed in. used_on: the last
-- day on which they did anything in it. token_used_on: the last day on which a token of theirs did. All are days where the organisation is, never a time of day. One in
-- another organisation says nothing here. They are written only while the organisation shows what single people do (settings.studio.showsPeople), and emptied when it stops.
--
-- organizations.member_days_since: from which day on they are known. Null: nothing was written yet.
--
-- Expand only: columns that are null. No code of before reads or writes them.
alter table organizations add column member_days_since date;
alter table memberships add column signed_in_on date;
alter table memberships add column signed_in_by text check (signed_in_by in ('account', 'email_code', 'single_sign_on', 'app'));
alter table memberships add column used_on date;
alter table memberships add column token_used_on date;
