-- 0017_traces: what the traces of the cases need to know (CNS-5, #1435).

-- How many spans of a case went out, or would have: a trace has an end, also when the work goes on for years.
alter table cases add column spans int not null default 0 check (spans >= 0);

-- An administrator lets the traces of an area hold what goes in and out, for a time. Events outside of it are sent without.
alter table areas
  add column trace_content_from timestamptz,
  add column trace_content_until timestamptz,
  add check ((trace_content_from is null) = (trace_content_until is null)),
  add check (trace_content_until > trace_content_from);
