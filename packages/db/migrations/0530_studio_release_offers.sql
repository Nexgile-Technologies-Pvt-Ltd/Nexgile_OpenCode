-- FLW-5 (#2066): which flows and agents a published release offers to other packages (docs/agents/other-packages.md), so that the canvas of another
-- project can offer them without reading every release of the organisation.
--
-- studio_releases.offers: written once, when the release is signed: what a flow or an agent with `open_to` is called, the packages that it names, and
-- the shape of what it takes and gives. Null: it offers nothing, or it is from before this column, when no package could say that others may use it.
--
-- Expand only: one column without a default.
alter table studio_releases add column offers jsonb check (jsonb_typeof(offers) = 'array' and jsonb_array_length(offers) > 0);
