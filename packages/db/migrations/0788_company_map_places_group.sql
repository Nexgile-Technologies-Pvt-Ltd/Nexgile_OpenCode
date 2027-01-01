-- GRF-1 (#2451): a box has a place in each group that it has been in (docs/cloud/company-map-graph.md).
--
-- company_map_places.within: the group in which the box stands at this place, by its name: `Sales`, or empty for entries without one, in the view without groups, and for a group itself.
--   x and y count from the corner of the group, so the place that a box had in another group says nothing about this one. An entry that goes to another area finds a place there, and its
--   old one when it comes back. Who sees fewer sources sees some things in another group, and that is a place of its own too.
--
-- Nothing reads the table yet: the routes of the graph come with the same release as this. What is in it stays, for the view without groups; in the others a box finds a new place.
alter table company_map_places add column within text not null default '' check (char_length(within) <= 300);
alter table company_map_places drop constraint company_map_places_pkey;
alter table company_map_places add constraint company_map_places_pkey primary key (org_id, view, within, key);
