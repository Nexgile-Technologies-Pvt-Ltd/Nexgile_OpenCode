-- 0321_read_as: an invoice came by email and once more on paper, an agent read "RE 2027 0815" in place of "RE-2027-0815", and it was paid twice (#2215). So it is kept how the key of an
-- action with money reads to a person. docs/agents/gateway.md#a-number-that-reads-like-one-that-was-done
-- A digest with a key of the Runtime, as in 0035: nobody can guess the number from it, and it stays when the values of the case go. Null: no money goes out, or an older version has done it.
alter table action_attempts add column reads_as text;
