-- CIX-9: the character set of a repository's mainframe files.
--
-- spec_project_repositories.code_page: the EBCDIC code page a project named for the repository, or null. Every other
-- character set is recognised from a file's bytes (@nexgile/shared/codebase-index/charset); EBCDIC is read only where a
-- project says so.
alter table spec_project_repositories add column code_page text;
alter table spec_project_repositories
  add constraint spec_project_repositories_code_page_check check (code_page is null or code_page in (
    'ibm037', 'ibm273', 'ibm277', 'ibm278', 'ibm280', 'ibm284', 'ibm285', 'ibm297', 'ibm500', 'ibm1047',
    'ibm1140', 'ibm1141', 'ibm1142', 'ibm1143', 'ibm1144', 'ibm1145', 'ibm1146', 'ibm1147', 'ibm1148')) not valid;
alter table spec_project_repositories validate constraint spec_project_repositories_code_page_check;
