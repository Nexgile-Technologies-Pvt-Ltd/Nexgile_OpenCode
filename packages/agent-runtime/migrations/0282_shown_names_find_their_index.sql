-- 0282_shown_names_find_their_index: a page with many names is there at once, also right after the directory of the company has brought thousands of people (#2215).
-- PostgreSQL keeps the plan of `shown_name` in each connection. Made while only a few people were here, it read the whole table for each name, until the statistics of the
-- table came, up to two minutes later: 500 names out of 2,000 people took 5 seconds, and 20,000 people ten times as long. The index of 0278 is always right for it.
-- Whoever replaces this function says it again.
alter function shown_name(people) set enable_seqscan = off;
