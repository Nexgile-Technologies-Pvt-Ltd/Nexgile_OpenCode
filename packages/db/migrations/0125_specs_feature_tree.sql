-- DOC-2.1 (#698): the feature tree. A feature document (DOC-1's kind `feature`) may sit under another feature of its
-- project (`parent_id`, at most five levels; the route refuses a cycle and a deeper tree, 409 `tree_invalid`), and
-- its place among its siblings is an order key (`position`: fractional keys over `0-9a-z`, compared as bytes, the same
-- keys as SPC-11's work items, `@nexgile/spec-model/order-key`). apps/platform-api/src/specs/feature-tree.ts.
--
-- Only a feature has a parent or a position. A parent is a feature of the same project (the route checks it, under
-- the project's row lock); when a parent is deleted its children move up to its own parent, and when a deleted parent
-- is purged a child that still names it goes to the top (`on delete set null (parent_id)`). The columns are new and
-- null, so the checks pass on every row; they are added `not valid` and validated afterwards, as 0119 does. The
-- foreign key's column is indexed by 0126 (concurrently).
alter table spec_documents add column parent_id uuid;
alter table spec_documents add column position text collate "C";
alter table spec_documents add constraint spec_documents_parent_fkey
  foreign key (org_id, parent_id) references spec_documents (org_id, id) on delete set null (parent_id) not valid;
alter table spec_documents validate constraint spec_documents_parent_fkey;
alter table spec_documents add constraint spec_documents_parent_check
  check (parent_id is null or (kind = 'feature' and spec_id is null and parent_id <> id)) not valid;
alter table spec_documents validate constraint spec_documents_parent_check;
alter table spec_documents add constraint spec_documents_position_check
  check (position is null or (kind = 'feature' and length(position) <= 64 and position ~ '^[0-9a-z]*[1-9a-z]$')) not valid;
alter table spec_documents validate constraint spec_documents_position_check;

-- The features made before this release get keys in the order the Features page listed them (by title), spread
-- evenly over three characters as `spreadKeys` does, so the first moves make short keys. A project holds at most 200
-- features; deleted ones get keys too.
with ranked as (
  select org_id, id,
         row_number() over (partition by org_id, project_id order by lower(title), name, id) as i,
         count(*) over (partition by org_id, project_id) as n
  from spec_documents
  where kind = 'feature' and spec_id is null and position is null
), keyed as (
  select org_id, id, ((i * 46656) / (n + 1))::int as v from ranked
)
update spec_documents d
set position = rtrim(
  substr('0123456789abcdefghijklmnopqrstuvwxyz', (k.v / 1296) % 36 + 1, 1)
  || substr('0123456789abcdefghijklmnopqrstuvwxyz', (k.v / 36) % 36 + 1, 1)
  || substr('0123456789abcdefghijklmnopqrstuvwxyz', k.v % 36 + 1, 1), '0')
from keyed k
where d.org_id = k.org_id and d.id = k.id;
