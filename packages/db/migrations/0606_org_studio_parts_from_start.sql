-- RDY-2 (#2128): what a new organisation begins with (docs/agents/new-parts.md#on-from-the-start, apps/platform-api/src/studio/parts/from-start.ts).
-- `from_start`: the part was on when the organisation was made. It is written in that transaction and never again, so that nothing goes on by itself in an
-- organisation that exists: every row of today is false. The part goes off by `is_on` like any other. Expand only.
alter table org_studio_parts add column from_start boolean not null default false;
