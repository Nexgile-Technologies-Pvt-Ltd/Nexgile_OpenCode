-- 0028_versions: a program of an older version works with newer tables when no migration asks for more (SHP-2, #1438).
--
-- For two reasons a migration only adds: while a new version is put in place, programs of both work side by side, and whoever steps back
-- starts the older one on the tables of the newer one. A migration that takes something away or changes its meaning says so in a line of
-- its own, `-- needs: 0030`: only a program that knows migration 0030 can work with the tables after it.

alter table program_versions
  add column needs int not null default 0 check (needs between 0 and migration); -- 0: every program
