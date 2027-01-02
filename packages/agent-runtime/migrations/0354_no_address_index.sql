-- migrate: no-transaction
-- 0354_no_address_index: before each letter goes out, the program asks when one to the same address came back last because nobody has it. Under the row-level security no question can use
-- the index over the addresses that did not get it (0347), so each of them read every letter of the area. These few are found by themselves, the last ones first.
drop index concurrently if exists letters_out_no_address_idx;
create index concurrently letters_out_no_address_idx on letters_out (area_id, came_at desc) where state = 'back' and why = 'no_address' and decision is distinct from 'right';
drop index concurrently if exists letters_out_back_idx;
