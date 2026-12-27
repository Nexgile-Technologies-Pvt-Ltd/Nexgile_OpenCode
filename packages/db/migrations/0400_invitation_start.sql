-- What a new member sees first (docs/cloud/organisations-and-roles.md): whoever invites them may name a spec or an agent of
-- Studio. It is kept by its id alone, read again whenever it is shown, and gone with the invitation. The constraint is added
-- without a look at the rows that are there and checked after it.

alter table invitations add column start_kind text, add column start_id uuid;
alter table invitations add constraint invitations_start_check
  check ((start_kind is null) = (start_id is null) and start_kind in ('spec', 'agent')) not valid;
alter table invitations validate constraint invitations_start_check;
