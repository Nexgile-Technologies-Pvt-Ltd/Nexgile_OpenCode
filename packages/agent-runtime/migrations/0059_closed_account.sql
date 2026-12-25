-- 0059_closed_account: the sign-in service says that the account of a person is closed (#1569). Until now only their session ended, and they
-- counted as somebody with their roles for 90 days more.

-- With it, `deactivated_at` is the service's word, and the next sign-in takes it back: the service lets them in again.
alter table people add column closed_by_service boolean not null default false;
alter table people add constraint people_closed_check check (deactivated_at is not null or not closed_by_service);
