-- What a new member sees first (0400) may also be a document of a project that belongs to no spec, such as the one-page summary for
-- people who decide (QAL-1). start_id is then its id, read again whenever it is shown. The constraint is changed without a look at the
-- rows that are there and checked after it. Expand only: every row of before passes.

alter table invitations drop constraint invitations_start_check;
alter table invitations add constraint invitations_start_check
  check ((start_kind is null) = (start_id is null) and start_kind in ('spec', 'agent', 'document')) not valid;
alter table invitations validate constraint invitations_start_check;
