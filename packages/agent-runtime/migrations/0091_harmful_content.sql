-- SAF-4: an email can be about a text that can hurt somebody. `about_id` is `run:` with the run, or `refused:` with the trouble and the hour.
alter table notices drop constraint notices_about_check;
alter table notices add constraint notices_about_check check (about in ('approval', 'question', 'stop', 'map', 'page', 'harm'));
