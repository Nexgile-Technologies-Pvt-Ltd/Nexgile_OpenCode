-- CNX-2 (#2097): the files of a published release are signed once more, with the report of newer tests (docs/agents/studio-releases.md#sign-the-same-files-again).
--
-- studio_releases.again_of: this request is about the files of that release, and keeps its number. It is asked for, approved and signed as every
-- other one. When it is signed, the release that it names gets the state `replaced`: it was published, and a later signature took its place. So one
-- row stays for each number that Runtimes can have, and both stay in the list of the project with who asked, why, and who approved.
-- published_at of such a request is that of the first signature, because it says since when the version is there and which one is the newest.
-- signed_again_at: when this signature was made.
--
-- studio_releases_open: a request to sign something again stands beside the one for the next version, and does not push it out.
--
-- Expand only: two columns without a default, one more state, and one more column in the index of the open requests.
alter table studio_releases add column again_of uuid;
alter table studio_releases add column signed_again_at timestamptz;
alter table studio_releases add constraint studio_releases_again_of_fkey foreign key (org_id, again_of) references studio_releases (org_id, id) on delete set null (again_of) not valid;
alter table studio_releases validate constraint studio_releases_again_of_fkey;
alter table studio_releases drop constraint studio_releases_state_check;
alter table studio_releases add constraint studio_releases_state_check check (state in ('asked', 'approved', 'published', 'taken_back', 'refused', 'withdrawn', 'replaced')) not valid;
alter table studio_releases validate constraint studio_releases_state_check;
alter table studio_releases drop constraint studio_releases_check5;
alter table studio_releases add constraint studio_releases_check5
  check ((state in ('published', 'taken_back', 'replaced')) = (published_at is not null and signed_with is not null and file_digest is not null and file_bytes is not null)) not valid;
alter table studio_releases validate constraint studio_releases_check5;
alter table studio_releases add constraint studio_releases_again_check check ((again_of is null and signed_again_at is null) or not for_tests) not valid;
alter table studio_releases validate constraint studio_releases_again_check;
create index studio_releases_again on studio_releases (org_id, again_of) where again_of is not null;
drop index studio_releases_open;
create unique index studio_releases_open on studio_releases (org_id, project_id, for_tests, (again_of is not null)) where state in ('asked', 'approved');
