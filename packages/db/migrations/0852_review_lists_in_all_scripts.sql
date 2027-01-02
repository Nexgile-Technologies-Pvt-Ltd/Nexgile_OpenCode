-- END-5 (#2215): the lists of the automatic review (0669, 0726) hold as many names as their forms take, in every script.
--
-- A form takes so many names, each with so many signs, and a sign of Chinese or Hindi has three bytes: 100 names with 200 signs are 60,099 bytes with the spaces between
-- them. The old checks had room for Latin letters alone, and whoever saved more read "internal error". Expand only: wider checks.

alter table review_repositories drop constraint review_repositories_branches_check;
alter table review_repositories add constraint review_repositories_branches_check check (cardinality(branches) <= 50 and octet_length(array_to_string(branches, ' ')) <= 31000) not valid;
alter table review_repositories validate constraint review_repositories_branches_check;

alter table review_repositories drop constraint review_repositories_authors_check;
alter table review_repositories add constraint review_repositories_authors_check check (cardinality(authors) <= 100 and octet_length(array_to_string(authors, ' ')) <= 61000) not valid;
alter table review_repositories validate constraint review_repositories_authors_check;

alter table review_repositories drop constraint review_repositories_authors_not_check;
alter table review_repositories add constraint review_repositories_authors_not_check check (cardinality(authors_not) <= 100 and octet_length(array_to_string(authors_not, ' ')) <= 61000) not valid;
alter table review_repositories validate constraint review_repositories_authors_not_check;

alter table review_repositories drop constraint review_repositories_paths_not_check;
alter table review_repositories add constraint review_repositories_paths_not_check check (cardinality(paths_not) <= 100 and octet_length(array_to_string(paths_not, ' ')) <= 61000) not valid;
alter table review_repositories validate constraint review_repositories_paths_not_check;

alter table review_approval_rules drop constraint review_approval_rules_paths_check;
alter table review_approval_rules add constraint review_approval_rules_paths_check check (cardinality(paths) between 1 and 50 and octet_length(array_to_string(paths, ' ')) <= 31000) not valid;
alter table review_approval_rules validate constraint review_approval_rules_paths_check;

alter table review_approval_rules drop constraint review_approval_rules_authors_check;
alter table review_approval_rules add constraint review_approval_rules_authors_check check (cardinality(authors) <= 100 and octet_length(array_to_string(authors, ' ')) <= 61000) not valid;
alter table review_approval_rules validate constraint review_approval_rules_authors_check;

alter table review_approval_rules drop constraint review_approval_rules_checks_check;
alter table review_approval_rules add constraint review_approval_rules_checks_check check (cardinality(checks) <= 50 and octet_length(array_to_string(checks, ' ')) <= 46000) not valid;
alter table review_approval_rules validate constraint review_approval_rules_checks_check;
