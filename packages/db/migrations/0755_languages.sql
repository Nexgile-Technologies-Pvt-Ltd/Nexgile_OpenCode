-- EVR-5 (#2399): the language of the app for a person (docs/translations.md).
--
-- users.language: the language that the person chose; null: the standard of their organisation, else their browser's.
-- users.browser_language: the language that the app took from their browser, for emails while nobody chose one.
-- The standard of an organisation is in organizations.settings (`language`).
--
-- Expand only. Both are codes of a list that the platform checks (`APP_LANGUAGE_CODES`): the database only holds their shape, so that a new language needs no migration.
alter table users
  add column language text check (language ~ '^[a-z]{2}(-[A-Za-z]{2,4})?$'),
  add column browser_language text check (browser_language ~ '^[a-z]{2}(-[A-Za-z]{2,4})?$');
