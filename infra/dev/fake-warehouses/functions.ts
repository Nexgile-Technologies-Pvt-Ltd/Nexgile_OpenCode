/** The functions of the warehouses that PostgreSQL has not, or has in another way. Each vendor has a schema of its own for them. */
import type { Vendor } from './tokens.ts'

/** What PostgreSQL has with the same name and the same meaning, for all of them. */
const EVERYWHERE = 'count sum min max avg coalesce nullif upper lower trim ltrim rtrim abs round floor ceil sign mod power sqrt concat replace left right greatest least row_number rank dense_rank lag lead first_value last_value ntile extract substring reverse lpad rpad exists stddev variance'

export const NATIVE: Readonly<Record<Vendor, ReadonlySet<string>>> = {
  snowflake: new Set(`${EVERYWHERE} length to_char split_part regexp_instr substr repeat md5 chr`.split(' ')),
  databricks: new Set(`${EVERYWHERE} length char_length split_part substr repeat md5 chr`.split(' ')),
  bigquery: new Set(`${EVERYWHERE} length char_length strpos substr repeat`.split(' ')),
  redshift: new Set(`${EVERYWHERE} length char_length strpos split_part to_char to_date to_timestamp substr btrim translate md5 repeat initcap chr ascii trunc random date_trunc date_part quote_ident quote_literal pg_backend_pid pg_get_constraintdef pg_get_userbyid obj_description array_to_string current_schema`.split(' ')),
}

const PARTS = `case lower(part) when 'second' then '1 second'::interval when 'minute' then '1 minute' when 'hour' then '1 hour' when 'day' then '1 day' when 'week' then '7 days' when 'month' then '1 month' when 'year' then '1 year' end`

/** They replace each place that fits. PostgreSQL stops after the first one. */
const REPLACES_ALL = `
    create function $s.regexp_replace(a text, b text, c text) returns text immutable language sql as $$ select pg_catalog.regexp_replace(a, b, c, 'g') $$;`

/** A day, and nothing for a text that is none, such as 30 February. */
const dayOrNothing = (day: string): string => `returns date immutable language plpgsql as $$ begin return ${day}; exception when data_exception then return null; end $$;`

/** `$s`: the schema. The context of the session stands in settings of the transaction. */
export const FUNCTIONS: Readonly<Record<Vendor, string>> = {
  // https://docs.snowflake.com/en/sql-reference/functions/translate: a second list that is longer than the first one is refused
  snowflake: `${REPLACES_ALL}
    create function $s.translate(a text, b text, c text) returns text immutable language plpgsql as $$ begin
      if length(c) > length(b) then raise exception 'String ''%'' is too long and would be truncated.', c; end if; return pg_catalog.translate(a, b, c); end $$;
    create function $s.startswith(a text, b text) returns boolean immutable language sql as $$ select starts_with(a, b) $$;
    create function $s.charindex(a text, b text) returns integer immutable language sql as $$ select strpos(b, a) $$;
    create function $s.collate(a text, spec text) returns text immutable language sql as $$ select a $$;
    create function $s.to_varchar(a anyelement) returns text stable language sql as $$ select a::text $$;
    create function $s.to_varchar(a date, form text) returns text immutable language sql as $$ select to_char(a, form) $$;
    create function $s.try_to_date(a text, form text) ${dayOrNothing('pg_catalog.to_date(a, form)')}
    create function $s.to_json(a jsonb) returns text immutable language sql as $$ select replace(replace(pg_catalog.to_json(a)::text, '": ', '":'), ', "', ',"') $$;
    create function $s.parse_json(a text) returns jsonb immutable language sql as $$ select a::jsonb $$;
    create function $s.hex_decode_string(a text) returns text immutable language sql as $$ select convert_from(decode(a, 'hex'), 'UTF8') $$;
    create function $s.to_binary(a text, format text) returns bytea immutable language sql as $$ select decode(a, lower(format)) $$;
    create function $s.regexp_like(a text, b text) returns boolean immutable language sql as $$ select a ~ ('^(?:' || b || ')$') $$;
    create function $s.dateadd(part text, n numeric, at timestamptz) returns timestamptz stable language sql as $$ select at + n * ${PARTS} $$;
    create function $s.dateadd(part text, n numeric, at timestamp) returns timestamp immutable language sql as $$ select at + n * ${PARTS} $$;
    create function $s.dateadd(part text, n numeric, at date) returns date immutable language sql as $$ select (at + n * ${PARTS})::date $$;
    create function $s.datediff(part text, a timestamp, b timestamp) returns bigint immutable language sql as $$ select case lower(part) when 'day' then b::date - a::date when 'hour' then (extract(epoch from date_trunc('hour', b) - date_trunc('hour', a)) / 3600)::bigint when 'minute' then (extract(epoch from date_trunc('minute', b) - date_trunc('minute', a)) / 60)::bigint end $$;
    create function $s.convert_timezone(zone text, at timestamptz) returns timestamptz stable language sql as $$ select at $$;
    create function $s.convert_timezone(zone text, at timestamp) returns timestamptz stable language sql as $$ select at at time zone zone $$;
    create function $s.current_version() returns text stable language sql as $$ select '9.38.1' $$;
    create function $s.current_role() returns text stable language sql as $$ select current_setting('wh.role') $$;
    create function $s.current_user() returns text stable language sql as $$ select current_setting('wh.user') $$;
    create function $s.current_warehouse() returns text stable language sql as $$ select current_setting('wh.warehouse') $$;
    create function $s.current_schema() returns text stable language sql as $$ select nullif(current_setting('wh.schema'), '') $$;
    create function $s.current_database() returns text stable language sql as $$ select current_setting('wh.database') $$;
    create function $s.current_available_roles() returns text stable language sql as $$ select current_setting('wh.roles') $$;
    create function $s.current_secondary_roles() returns text stable language sql as $$ select current_setting('wh.secondary') $$;
    create function $s.flatten("INPUT" jsonb) returns table ("SEQ" integer, "KEY" text, "PATH" text, "INDEX" bigint, "VALUE" jsonb) immutable language sql as $$ select 1, null::text, '[' || n - 1 || ']', n - 1, v from jsonb_array_elements($1) with ordinality as t(v, n) $$;
    create function $s.generator("ROWCOUNT" integer) returns table ("_" integer) immutable language sql as $$ select generate_series(1, $1) $$;
    create function wh.text_of(a jsonb) returns text immutable language sql as $$ select a #>> '{}' $$;
    create cast (jsonb as text) with function wh.text_of(jsonb);
    create function $s.system$wait(n integer) returns text volatile language sql as $$ select 'waited ' || n || ' seconds' from pg_sleep(n) $$;`,
  // the signs to take off stand in front: https://docs.databricks.com/aws/en/sql/language-manual/functions/ltrim
  databricks: `${REPLACES_ALL}
    create function $s.translate(a text, b text, c text) returns text immutable language sql as $$ select pg_catalog.translate(a, b, c) $$;
    create function $s.ltrim(a text) returns text immutable language sql as $$ select pg_catalog.ltrim(a) $$;
    create function $s.ltrim(signs text, a text) returns text immutable language sql as $$ select pg_catalog.ltrim(a, signs) $$;
    create function $s.rtrim(a text) returns text immutable language sql as $$ select pg_catalog.rtrim(a) $$;
    create function $s.rtrim(signs text, a text) returns text immutable language sql as $$ select pg_catalog.rtrim(a, signs) $$;
    create function $s.startswith(a text, b text) returns boolean immutable language sql as $$ select starts_with(a, b) $$;
    create function $s.collate(a text, spec text) returns text immutable language sql as $$ select a $$;
    create function $s.locate(a text, b text) returns integer immutable language sql as $$ select strpos(b, a) $$;
    create function $s.to_json(a jsonb) returns text immutable language sql as $$ select replace(replace(a::text, '": ', '":'), ', "', ',"') $$;
    create function $s.unhex(a text) returns bytea immutable language sql as $$ select pg_catalog.decode(a, 'hex') $$;
    create function $s.decode(a bytea, letters text) returns text immutable language sql as $$ select convert_from(a, letters) $$;
    create function $s.from_json(a text, what text) returns jsonb immutable language sql as $$ select a::jsonb $$;
    create function $s.parse_json(a text) returns jsonb immutable language sql as $$ select a::jsonb $$;
    create function $s.array(variadic a anyarray) returns jsonb immutable language sql as $$ select to_jsonb(a) $$;
    create function $s.named_struct(name text, a anyelement) returns jsonb immutable language sql as $$ select jsonb_build_object(name, a) $$;
    create function $s.named_struct(name text, a text) returns jsonb immutable language sql as $$ select jsonb_build_object(name, a) $$;
    create function $s.explode(a jsonb) returns setof text immutable language sql as $$ select jsonb_array_elements_text(a) $$;
    create function $s.try_cast(a text, as_is date) ${dayOrNothing('a::date')}
    create function $s.unix_micros(at timestamptz) returns bigint immutable language sql as $$ select (extract(epoch from at) * 1000000)::bigint $$;
    create function $s.date_format(at timestamp, form text) returns text immutable language sql as $$ select to_char(at, case form when 'yyyy-MM-dd' then 'YYYY-MM-DD' when 'HH:mm:ss' then 'HH24:MI:SS' end) $$;
    create function $s.date_add(at date, n integer) returns date immutable language sql as $$ select at + n $$;
    create function $s.datediff(b date, a date) returns integer immutable language sql as $$ select b - a $$;
    create function $s.convert_timezone(zone text, at timestamptz) returns timestamp stable language sql as $$ select at at time zone zone $$;
    create function $s.version() returns text stable language sql as $$ select '17.3.2 6ed1cf6f9ad2f7d5b7a1b0a2ef3bd9b2f0a7e0d1' $$;
    create function $s.current_user() returns text stable language sql as $$ select current_setting('wh.user') $$;
    create function $s.session_user() returns text stable language sql as $$ select current_setting('wh.user') $$;
    create function $s.current_catalog() returns text stable language sql as $$ select current_setting('wh.catalog') $$;
    create function $s.current_schema() returns text stable language sql as $$ select current_setting('wh.schema') $$;
    create function $s.current_timezone() returns text stable language sql as $$ select 'Etc/UTC' $$;
    create function $s.is_account_group_member(name text) returns boolean stable language sql as $$ select name = any(string_to_array(current_setting('wh.groups'), ',')) $$;`,
  // https://docs.cloud.google.com/bigquery/docs/reference/standard-sql/string_functions#translate: a sign that stands twice in the first list is refused
  bigquery: `${REPLACES_ALL}
    create function $s.translate(a text, b text, c text) returns text immutable language plpgsql as $$ begin
      if (select count(*) <> count(distinct one) from regexp_split_to_table(b, '') one) then raise exception 'Duplicate character in TRANSLATE source characters'; end if; return pg_catalog.translate(a, b, c); end $$;
    create function $s.code_points_to_string(a jsonb) returns text immutable language sql as $$ select string_agg(chr(one::int), '' order by at) from jsonb_array_elements_text(a) with ordinality as u(one, at) $$;
    create function $s.parse_json(a text) returns jsonb immutable language sql as $$ select a::jsonb $$;
    create function $s.from_hex(a text) returns bytea immutable language sql as $$ select decode(a, 'hex') $$;
    create function $s.safe_convert_bytes_to_string(a bytea) returns text immutable language sql as $$ select convert_from(a, 'UTF8') $$;
    create function $s.md5(a text) returns bytea immutable language sql as $$ select decode(pg_catalog.md5(a), 'hex') $$;
    create function $s.starts_with(a text, b text) returns boolean immutable language sql as $$ select pg_catalog.starts_with(a, b) $$;
    create function $s.collate(a text, spec text) returns text immutable language sql as $$ select a $$;
    create function $s.to_json_string(a jsonb) returns text immutable language sql as $$ select replace(replace(a::text, '": ', '":'), ', "', ',"') $$;
    create function $s.json_value_array(a text) returns text[] immutable language sql as $$ select array(select jsonb_array_elements_text(a::jsonb)) $$;
    create function $s.regexp_contains(a text, b text) returns boolean immutable language sql as $$ select a ~ b $$;
    create function $s.date(at date) returns date immutable language sql as $$ select at $$;
    create function $s.date(at timestamp) returns date immutable language sql as $$ select at::date $$;
    create function $s.date(at timestamptz) returns date immutable language sql as $$ select (at at time zone 'UTC')::date $$;
    create function $s.datetime(at timestamptz, zone text) returns timestamp stable language sql as $$ select at at time zone zone $$;
    create function $s.date_add(at date, n interval) returns date immutable language sql as $$ select (at + n)::date $$;
    create function $s.date_diff(b date, a date, part text) returns bigint immutable language sql as $$ select case part when 'day' then b - a end $$;
    create function $s.ifnull(a anyelement, b anyelement) returns anyelement immutable language sql as $$ select coalesce(a, b) $$;
    create function $s.session_user() returns text stable language sql as $$ select current_setting('wh.user') $$;`,
  redshift: `${REPLACES_ALL}
    ${(['=', '<>', '<', '<=', '>', '>='] as const).map((sign, at) => `
    -- blanks at the end of a text say nothing when it is compared
    create function wh.text_${at}(a text, b text) returns boolean immutable language sql as $$ select rtrim(a, ' ') operator(pg_catalog.${sign}) rtrim(b, ' ') $$;
    create operator $s.${sign} (leftarg = text, rightarg = text, function = wh.text_${at});`).join('')}
    create function $s.len(a text) returns integer immutable language sql as $$ select length(a) $$;
    create function $s.concat(a text, b text) returns text immutable language sql as $$ select a || b $$;
    create function $s.collate(a text, spec text) returns text immutable language sql as $$ select a $$;
    create function $s.json_parse(a text) returns jsonb immutable language sql as $$ select a::jsonb $$;
    -- nothing becomes the text "null"
    create function $s.json_serialize(a jsonb) returns text immutable language sql as $$ select coalesce(replace(replace(a::text, '": ', '":'), ', "', ',"'), 'null') $$;
    create function $s.from_hex(a text) returns bytea immutable language sql as $$ select decode(a, 'hex') $$;
    create function $s.from_varbyte(a bytea, form text) returns text immutable language sql as $$ select case lower(form) when 'hex' then encode(a, 'hex') else convert_from(a, 'UTF8') end $$;
    create function $s.to_hex(a bytea) returns text immutable language sql as $$ select encode(a, 'hex') $$;
    create function $s.getdate() returns timestamp stable language sql as $$ select now() at time zone 'UTC' $$;
    create function $s.dateadd(part text, n numeric, at timestamptz) returns timestamptz stable language sql as $$ select at + n * ${PARTS} $$;
    create function $s.dateadd(part text, n numeric, at timestamp) returns timestamp immutable language sql as $$ select at + n * ${PARTS} $$;
    create function $s.dateadd(part text, n numeric, at date) returns timestamp immutable language sql as $$ select at + n * ${PARTS} $$;
    create function $s.datediff(part text, a timestamp, b timestamp) returns bigint immutable language sql as $$ select case lower(part) when 'day' then b::date - a::date when 'hour' then (extract(epoch from date_trunc('hour', b) - date_trunc('hour', a)) / 3600)::bigint when 'minute' then (extract(epoch from date_trunc('minute', b) - date_trunc('minute', a)) / 60)::bigint end $$;
    create function $s.convert_timezone(target text, at timestamp) returns timestamp stable language sql as $$ select at at time zone 'UTC' at time zone target $$;
    create function $s.convert_timezone(source text, target text, at timestamp) returns timestamp stable language sql as $$ select at at time zone source at time zone target $$;
    create function $s.version() returns text immutable language sql as $$ select 'PostgreSQL 8.0.2 on i686-pc-linux-gnu, compiled by GCC gcc (GCC) 3.4.2 20041017 (Red Hat 3.4.2-6.fc3), Redshift 1.0.127393'::text $$;
    create function $s.current_user() returns text stable language sql as $$ select current_setting('wh.user') $$;
    create function $s.current_database() returns text stable language sql as $$ select current_setting('wh.database') $$;`,
}

/** The names of the functions that a text makes. */
export const ownOf = (vendor: Vendor): ReadonlySet<string> => new Set([...FUNCTIONS[vendor].matchAll(/create function \$s\.([\w$]+)\(/g)].map(([, name]) => name!))
