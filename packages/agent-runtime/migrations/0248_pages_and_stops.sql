-- BLD-4: a page that nobody reads because somebody has stopped the area. It is read as soon as the area goes on.
alter table page_pieces drop constraint page_pieces_why_check;
alter table page_pieces add constraint page_pieces_why_check check (why in ('too_much', 'broken', 'not_allowed', 'no_money', 'too_many', 'away', 'stopped'));
