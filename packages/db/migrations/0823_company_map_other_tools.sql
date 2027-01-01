-- USE-8 (#2472): an organisation can keep other AI tools out of its company map, and out of the sources that are asked with its names, while they go on with Specs and with threads
-- (apps/platform-api/src/mcp/company-map/). Open at first: a tool has only what a person allowed it, and nobody allowed the map before.
--
-- Expand only: a column with a constant default, so no row is written. The release before this one does not read it, and has none of these tools.
alter table company_maps add column other_tools boolean not null default true;
