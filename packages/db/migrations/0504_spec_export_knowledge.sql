-- KNW-2: whether the pages of Knowledge go with an export to a repository. The exports of before had none.
alter table spec_exports add column include_knowledge boolean not null default false;
