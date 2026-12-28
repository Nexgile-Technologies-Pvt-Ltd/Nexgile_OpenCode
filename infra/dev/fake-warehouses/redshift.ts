/**
 * A made-up Redshift: the line to it, which speaks the protocol of PostgreSQL, the catalogue, the list of questions, and the two services of
 * AWS that give a password for an hour. It follows, as read on 28 December 2026:
 *
 *   https://docs.aws.amazon.com/redshift/latest/dg/c_redshift-and-postgres-sql.html           what of PostgreSQL is not there
 *   https://docs.aws.amazon.com/redshift/latest/dg/c_SQL_functions_leader_node_only.html      what stands beside no table of a user
 *   https://docs.aws.amazon.com/redshift/latest/dg/r_names.html                               names in small letters, also in quotes
 *   https://docs.aws.amazon.com/redshift/latest/dg/r_Character_types.html                     blanks at the end of a text
 *   https://docs.aws.amazon.com/redshift/latest/dg/r_GRANT.html, r_SVV_RELATION_PRIVILEGES.html   rights
 *   https://docs.aws.amazon.com/redshift/latest/dg/SYS_QUERY_HISTORY.html, SYS_QUERY_DETAIL.html  what a question took
 *   https://docs.aws.amazon.com/redshift/latest/APIReference/API_GetClusterCredentialsWithIAM.html
 *   https://docs.aws.amazon.com/redshift-serverless/latest/APIReference/API_GetCredentials.html
 *
 * Behind the line stands a PostgreSQL, which does the work. Whatever Redshift does not know is refused on the way to it, and what comes back
 * looks as there. A client that goes away is not noticed until the question is over, so only a cancel or the limit of time ends one.
 */
import { createHash, createHmac, randomBytes, randomInt } from 'node:crypto'
import { createServer, type AddressInfo, type Socket } from 'node:net'
import pg from 'pg'
import { isOver, isText, pause, Refusal, startHttp, type AskedQuestion, type Call, type Fault, type FaultOrder, type HttpFake, type Reply } from './core.ts'
import { NATIVE, openStore, ownOf, type Store } from './store.ts'
import { CannotRead, statementsOf, tokensOf } from './tokens.ts'
import { quotedName, textLiteral, translate, UnknownFunction, UnknownTable, UnknownType, type Translated, type VendorSql } from './translate.ts'
import { boundValues, errorOf, fieldsOfAnswer, int32, messageOf, Messages, partsOfError, rowOf, textAt, valuesAt, type Message } from './wire.ts'

interface Account {
  name: string
  /** Null: nobody signs in with a password. */
  password: string | null
  /** It is kept in a way that only the programs of Redshift can use. */
  isDigest?: boolean
  isSuper: boolean
  /** Passwords for a while, which the services of AWS gave. */
  lent: Map<string, number>
}

interface Question extends AskedQuestion {
  tables: Translated['tables']
  /** It needs the machines that hold the rows, and not only the one that plans. */
  isWork: boolean
}

/** One session: `near` is the client, `far` the PostgreSQL behind. */
interface Line {
  account: Account
  pid: number
  near: Socket
  far: Socket
  isGone: boolean
  /** What is set for this transaction, and for the whole session. */
  set: Map<string, string>
  always: Map<string, string>
  question: Question | null
  /** The statements by their names, for those that set something. */
  setting: Map<string, string>
  fault: Fault | null
  rows: number
  /** How each column of the answer is written, when it is not as PostgreSQL does. */
  forms: Array<((value: Buffer) => Buffer) | null> | null
}

export interface AwsKey {
  accessKeyId: string
  secretAccessKey: string
  sessionToken?: string
  /** The role of AWS whose key it is. */
  role: string
  /** Whether a rule of AWS lets it ask for a password. */
  mayAsk: boolean
}

export interface FakeRedshift extends Pick<HttpFake, 'calls'> {
  host: string
  port: number
  database: string
  /** The two services of AWS that give a password for a while. */
  api: { url: string; region: string; cluster: string; workgroup: string; keys: AwsKey[]; /** Which another account of AWS lets somebody take, with the word that its owner gave them. */ roles: Array<{ arn: string; externalId: string; gives: AwsKey }>; /** Seconds. */ holds: number }
  store: Pick<Store, 'query' | 'working'>
  /** As an administrator. Several statements stand one after the other with ";" between them. */
  run(text: string, values?: ReadonlyArray<string | number | null>): Promise<Array<Record<string, unknown>>>
  questions(): AskedQuestion[]
  /** What a question about this table (`shop.orders`) reads. Nobody says it before. */
  sizes: Map<string, { read: number }>
  order(order: FaultOrder): void
  settle(): void
  called(): number
  /** Nobody has asked for a while: the next question that needs the machines waits so long. */
  sleep(ms: number): void
  /** Ends every line. */
  signOut(): void
  /** Takes no password any more that a service of AWS gave. */
  forget(): void
  close(): Promise<void>
}

const SUPER = 4000
const VARBYTE = 6551
const typeOf: VendorSql['typeOf'] = (name, args) => {
  const length = (most: number, usual: number | null): string | null => {
    const count = args[0] === undefined ? usual : /^max$/i.test(args[0]) ? most : Number(args[0])
    return count === null ? '' : count >= 1 && count <= most ? `(${count})` : null
  }
  const same = (pg: string) => ({ pg, said: pg })
  switch (name) {
    case 'SMALLINT': case 'INT2': return same('smallint')
    case 'INTEGER': case 'INT': case 'INT4': return same('integer')
    case 'BIGINT': case 'INT8': return same('bigint')
    case 'DECIMAL': case 'NUMERIC': {
      const [precision, scale] = [Number(args[0] ?? 18), Number(args[1] ?? 0)]
      return precision > 38 || scale > 37 || scale > precision ? null : same(`numeric(${precision}, ${scale})`)
    }
    case 'REAL': case 'FLOAT4': return same('real')
    case 'FLOAT': case 'FLOAT8': case 'DOUBLE PRECISION': return same('double precision')
    case 'BOOLEAN': case 'BOOL': return same('boolean')
    case 'CHAR': case 'CHARACTER': case 'NCHAR': case 'BPCHAR': {
      const long = length(4_096, name === 'BPCHAR' ? 256 : 1)
      return long === null ? null : same(`character${long}`)
    }
    case 'VARCHAR': case 'CHARACTER VARYING': case 'NVARCHAR': case 'TEXT': {
      const long = length(65_535, null)
      return long === null ? null : same(`varchar${long}`)
    }
    case 'DATE': return same('date')
    case 'TIME': return same('time')
    case 'TIMETZ': return same('timetz')
    case 'TIMESTAMP': return same('timestamp')
    case 'TIMESTAMPTZ': return same('timestamptz')
    case 'SUPER': return { pg: 'jsonb', said: 'super' }
    case 'VARBYTE': case 'VARBINARY': case 'BINARY VARYING': return { pg: 'bytea', said: 'binary varying' }
    default: return null
  }
}

/** Only the machine that plans has them, and it cannot join them with rows of a user. */
const LEADER_VIEWS = new Set(['pg_namespace', 'pg_class', 'pg_attribute', 'pg_attrdef', 'pg_constraint', 'pg_description', 'pg_user', 'pg_get_late_binding_view_cols'])
const LEADER_FUNCTIONS = new Set(['current_schema', 'has_table_privilege', 'has_schema_privilege', 'has_database_privilege', 'substr', 'format_type', 'pg_get_constraintdef', 'pg_get_userbyid', 'obj_description', 'array_to_string', 'version'])
const SYSTEM_VIEWS = new Set(['svv_relation_privileges', 'svv_schema_privileges', 'svv_database_privileges', 'svv_system_privileges', 'svv_user_grants', 'sys_query_history', 'sys_query_detail'])

const SEES = "(select rolsuper from pg_roles where rolname = session_user)"
const VISIBLE = "(select g.rolname is null or g.rolname = session_user or pg_has_role(session_user, g.oid, 'member') or s.rolsuper from pg_roles s where s.rolname = session_user)"
const CATALOGUE = `
  grant create, usage on schema public to public;
  create table wh.grantees (name text primary key, kind text not null);
  -- the rights that PostgreSQL has not. "place": the schema, and "relation" in it, of a scope of its own
  create table wh.granted (scope text not null, place text, relation text, privilege text not null, grantee text not null);
  create table wh.sessions (pid integer primary key, name text not null);
  create table wh.late (rel oid primary key);
  create table wh.history (query_id bigint primary key, user_name text not null, query_label text, session_id integer, status text not null, elapsed_time bigint not null, result_cache_hit boolean not null, input_bytes bigint not null, wrote text not null);
  grant select on all tables in schema wh to public;
  -- without the front that keeps the roles of one fake apart from those of another
  create function wh.plain(role name) returns text immutable language sql as $$ select case when role is null then null when role like 'fake\\_%' then substr(role, 15) else 'admin' end $$;
  create function wh.no(code text, words text, variadic given text[] default '{}') returns text language plpgsql as $$ begin raise exception using errcode = code, message = words; end $$;

  create view wh_redshift.pg_namespace as select oid, nspname, nspowner, nspacl from pg_catalog.pg_namespace where nspname not in ('wh', 'wh_redshift', 'pg_toast');
  create view wh_redshift.pg_class as select c.oid, c.relname, c.relnamespace, c.relkind, c.relowner, c.relacl,
      -- one that nobody has looked at yet has this number
      case when c.reltuples < 0 then 0.001 else c.reltuples end::real as reltuples
    from pg_catalog.pg_class c where c.relkind in ('r', 'v') and c.relnamespace not in (select oid from pg_catalog.pg_namespace where nspname in ('wh', 'wh_redshift', 'pg_toast'));
  create view wh_redshift.pg_attribute as select attrelid, attname, attnum, attnotnull, attisdropped, atthasdef, atttypmod, case atttypid when 3802 then ${SUPER} when 17 then ${VARBYTE} else atttypid::integer end as atttypid
    from pg_catalog.pg_attribute where attnum > 0 and attrelid not in (select rel from wh.late);
  create view wh_redshift.pg_attrdef as select adrelid, adnum, pg_get_expr(adbin, adrelid) as adsrc from pg_catalog.pg_attrdef
    union all select attrelid, attnum, '"identity"(' || attrelid || ', 0, ''1,1''::text)' from pg_catalog.pg_attribute where attidentity <> '';
  create view wh_redshift.pg_constraint as select oid, conname, connamespace, contype, conrelid, confrelid from pg_catalog.pg_constraint;
  create view wh_redshift.pg_description as select objoid, classoid, objsubid, description from pg_catalog.pg_description;
  create view wh_redshift.pg_user as select wh.plain(rolname)::name as usename, oid::integer as usesysid, rolcreatedb as usecreatedb, rolsuper as usesuper from pg_catalog.pg_roles where rolcanlogin and rolname like 'fake\\_%';
  create function wh_redshift.format_type(type integer, modifier integer) returns text stable language sql as $$
    select case type when ${SUPER} then 'super' when ${VARBYTE} then 'binary varying(64000)' when 25 then 'character varying(65535)' else pg_catalog.format_type(type::oid, modifier) end $$;
  create view wh_redshift.pg_get_late_binding_view_cols as select n.nspname, c.relname, a.attname, wh_redshift.format_type(case a.atttypid when 3802 then ${SUPER} when 17 then ${VARBYTE} else a.atttypid::integer end, a.atttypmod) as col_type, a.attnum::integer
    from wh.late l join pg_catalog.pg_class c on c.oid = l.rel join pg_catalog.pg_namespace n on n.oid = c.relnamespace join pg_catalog.pg_attribute a on a.attrelid = c.oid and a.attnum > 0;

  create function wh.owns(owner oid) returns boolean stable language sql as $$ select ${SEES} or pg_has_role(session_user, owner, 'member') $$;
  -- as an account of a system from before there were roles: what a role was given, this one does not know
  create function wh.holds(acl aclitem[], wanted text) returns boolean stable language sql as $$
    select exists (select from aclexplode(acl) a left join pg_catalog.pg_roles r on r.oid = a.grantee left join wh.grantees g on g.name = wh.plain(r.rolname)
      where a.privilege_type = wanted and (a.grantee = 0 or r.rolname = session_user or g.kind = 'group' and pg_has_role(session_user, r.oid, 'member'))) $$;
  create function wh_redshift.has_schema_privilege(place text, privilege text) returns boolean stable language plpgsql as $$
    declare one pg_catalog.pg_namespace; begin
      -- the name as it is, while the one of a table is written as in a statement
      select * into one from pg_catalog.pg_namespace n where n.nspname = place;
      if one.oid is null then raise exception using errcode = '3F000', message = 'schema "' || place || '" does not exist'; end if;
      if upper(privilege) not in ('CREATE', 'USAGE', 'ALTER', 'DROP') then raise exception using errcode = '22023', message = 'unrecognized privilege type: "' || privilege || '"'; end if;
      return wh.owns(one.nspowner) or wh.holds(one.nspacl, upper(privilege));
    end $$;
  create function wh_redshift.has_table_privilege(place text, privilege text) returns boolean stable language plpgsql as $$
    declare one pg_catalog.pg_class; front text := (parse_ident(place))[1]; begin
      if array_length(parse_ident(place), 1) = 2 and not wh_redshift.has_schema_privilege(front, 'USAGE') then raise exception using errcode = '42501', message = 'permission denied for schema ' || front; end if;
      select c.* into one from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace where pg_catalog.quote_ident(n.nspname) || '.' || pg_catalog.quote_ident(c.relname) = place;
      if one.oid is null then raise exception using errcode = '42P01', message = 'relation "' || place || '" does not exist'; end if;
      if upper(privilege) not in ('SELECT', 'INSERT', 'UPDATE', 'DELETE', 'DROP', 'REFERENCES') then raise exception using errcode = '22023', message = 'unrecognized privilege type: "' || privilege || '"'; end if;
      return wh.owns(one.relowner) or wh.holds(one.relacl, upper(privilege))
        or exists (select from wh.granted g where g.scope = 'RELATION' and g.privilege = upper($2) and quote_ident(g.place) || '.' || quote_ident(g.relation) = $1 and g.grantee in (select wh.plain(session_user) union select 'public'));
    end $$;

  create function wh_redshift.has_database_privilege(place text, privilege text) returns boolean stable language plpgsql as $$ begin
      if place <> current_setting('wh.database') then raise exception using errcode = '3D000', message = 'database "' || place || '" does not exist'; end if;
      if upper(privilege) not in ('CREATE', 'TEMP', 'TEMPORARY', 'USAGE') then raise exception using errcode = '22023', message = 'unrecognized privilege type: "' || privilege || '"'; end if;
      return upper(privilege) like 'TEMP%' or ${SEES} or exists (select from wh.granted g where g.scope = 'DATABASE' and g.privilege in (upper($2), 'ALL') and (g.grantee in (wh.plain(session_user), 'public')
        or exists (select from pg_catalog.pg_roles r join wh.grantees k on k.name = g.grantee and k.kind = 'group' where r.rolname like 'fake\\_%' and wh.plain(r.rolname) = g.grantee and pg_has_role(session_user, r.oid, 'member')))); end $$;
  create function wh_redshift.pg_get_userbyid(who oid) returns text stable language sql as $$ select coalesce((select wh.plain(rolname) from pg_catalog.pg_roles where oid = who), 'unknown') $$;
  create function wh_redshift.current_schema() returns text stable language sql as $$ select s::text from unnest(pg_catalog.current_schemas(false)) with ordinality as p(s, n) where s not in ('wh_redshift', 'pg_catalog') order by n limit 1 $$;
  -- it makes no text of a yes or no
  create function wh.no_text(boolean) returns text language plpgsql as $$ begin raise exception using errcode = '42846', message = 'cannot cast type boolean to character varying'; end $$;
  update pg_catalog.pg_cast set castfunc = 'wh.no_text(boolean)'::regprocedure where castsource = 16 and casttarget in (25, 1042, 1043);

  create view wh_redshift.svv_relation_privileges as
    select n.nspname::text as namespace_name, c.relname::text as relation_name, a.privilege_type::text as privilege_type, a.grantee::integer as identity_id, coalesce(wh.plain(g.rolname), 'public') as identity_name, coalesce((select kind from wh.grantees where name = wh.plain(g.rolname)), 'public') as identity_type, a.is_grantable as admin_option
      from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace, aclexplode(c.relacl) a left join pg_catalog.pg_roles g on g.oid = a.grantee where a.grantee <> c.relowner and n.nspname not like 'wh%' and ${VISIBLE}
    union all select w.place, w.relation, w.privilege, 0, w.grantee, coalesce(k.kind, 'public'), false from wh.granted w left join wh.grantees k on k.name = w.grantee left join pg_catalog.pg_roles g on wh.plain(g.rolname) = w.grantee and g.rolname like 'fake\\_%' where w.scope = 'RELATION' and ${VISIBLE};
  create view wh_redshift.svv_schema_privileges as
    select n.nspname::text as namespace_name, a.privilege_type::text as privilege_type, a.grantee::integer as identity_id, coalesce(wh.plain(g.rolname), 'public') as identity_name, coalesce((select kind from wh.grantees where name = wh.plain(g.rolname)), 'public') as identity_type, a.is_grantable as admin_option, 'SCHEMA'::text as privilege_scope
      from pg_catalog.pg_namespace n, aclexplode(n.nspacl) a left join pg_catalog.pg_roles g on g.oid = a.grantee where a.grantee <> n.nspowner and n.nspname not like 'wh%' and ${VISIBLE}
    union all select w.place, w.privilege, 0, w.grantee, coalesce(k.kind, 'public'), false, 'TABLES' from wh.granted w left join wh.grantees k on k.name = w.grantee left join pg_catalog.pg_roles g on wh.plain(g.rolname) = w.grantee and g.rolname like 'fake\\_%' where w.scope = 'TABLES' and ${VISIBLE};
  create view wh_redshift.svv_database_privileges as
    select current_setting('wh.database') as database_name, w.privilege as privilege_type, 0 as identity_id, w.grantee as identity_name, coalesce(k.kind, 'public') as identity_type, false as admin_option, w.scope as privilege_scope
      from wh.granted w left join wh.grantees k on k.name = w.grantee left join pg_catalog.pg_roles g on wh.plain(g.rolname) = w.grantee and g.rolname like 'fake\\_%' where w.scope in ('DATABASE', 'DATABASE TABLES') and ${VISIBLE};
  create view wh_redshift.svv_system_privileges as
    select w.privilege as system_privilege, 0 as identity_id, w.grantee as identity_name, k.kind as identity_type from wh.granted w join wh.grantees k on k.name = w.grantee join pg_catalog.pg_roles g on wh.plain(g.rolname) = w.grantee and g.rolname like 'fake\\_%' where w.scope = 'SYSTEM' and ${VISIBLE};
  create view wh_redshift.svv_user_grants as select wh.plain(m.rolname) as user_name, wh.plain(r.rolname) as role_name, false as admin_option
    from pg_catalog.pg_auth_members a join pg_catalog.pg_roles m on m.oid = a.member join pg_catalog.pg_roles r on r.oid = a.roleid join wh.grantees k on k.name = wh.plain(r.rolname) and k.kind = 'role' where m.rolname like 'fake\\_%' and (m.rolname = session_user or ${SEES});
  create view wh_redshift.sys_query_history as select query_id, query_label::character(320) as query_label, session_id, status::character(10) as status, elapsed_time, result_cache_hit, user_name::character(128) as username from wh.history where user_name = wh.plain(session_user) or ${SEES};
  create view wh_redshift.sys_query_detail as select h.query_id, s as step_id, 'scan'::text as step_name, case when s = 1 then h.input_bytes - h.input_bytes / 2 else h.input_bytes / 2 end as input_bytes
    from wh.history h cross join generate_series(1, 2) s where not h.result_cache_hit and (h.user_name = wh.plain(session_user) or ${SEES});

  create function wh_redshift.user_is_member_of(who text, identity text) returns boolean stable language plpgsql as $$ begin
      if who <> wh.plain(session_user) and not ${SEES} then raise exception using errcode = '42501', message = 'permission denied'; end if;
      return exists (select from pg_catalog.pg_roles r join pg_catalog.pg_roles m on wh.plain(m.rolname) = who and m.rolname like 'fake\\_%' where wh.plain(r.rolname) = identity and r.rolname like 'fake\\_%' and pg_has_role(m.oid, r.oid, 'member')); end $$;
  create function wh_redshift.pg_cancel_backend(which integer) returns integer security definer language plpgsql as $$ begin
      if not exists (select from wh.sessions where pid = which and (name = wh.plain(session_user) or ${SEES})) then raise exception using errcode = '42501', message = 'must be superuser to cancel other users'' queries'; end if;
      perform pg_catalog.pg_cancel_backend(which); return 1; end $$;
  create function wh_redshift.set_config(name text, value text, is_local boolean) returns text volatile language plpgsql as $$ begin
      case lower(name)
        when 'search_path' then perform pg_catalog.set_config('search_path', 'wh_redshift, pg_catalog, ' || value, is_local);
        when 'statement_timeout' then perform pg_catalog.set_config('statement_timeout', value, is_local);
        when 'timezone' then perform pg_catalog.set_config('timezone', value, is_local);
        when 'query_group' then perform pg_catalog.set_config('wh.query_group', value, is_local);
        when 'datestyle' then if value !~* '^iso' then raise exception using errcode = '0A000', message = 'the fake writes days in one way'; end if;
        when 'extra_float_digits' then if value::integer not between -15 and 2 then raise exception using errcode = '22023', message = value || ' is outside the valid range for parameter "extra_float_digits" (-15 .. 2)'; end if;
        when 'enable_result_cache_for_session', 'enable_case_sensitive_identifier' then perform value::boolean;
        else raise exception using errcode = '42704', message = 'unrecognized configuration parameter "' || name || '"';
      end case;
      return value; end $$;
  grant select on all tables in schema wh_redshift to public;`

/** https://docs.aws.amazon.com/redshift/latest/dg/r_enable_case_sensitive_identifier.html */
const CAPITALS = 'enable_case_sensitive_identifier'
/** Every sign of ASCII in small letters, also in quotes. */
const small = (name: string): string => name.replace(/[A-Z]+/g, (all) => all.toLowerCase())

const sha256 = (data: string): string => createHash('sha256').update(data).digest('hex')
const md5 = (...parts: Array<string | Buffer>): string => parts.reduce((hash, part) => hash.update(part), createHash('md5')).digest('hex')

/** A number with so many digits, as C writes it with `%g`. */
function withDigits(text: string, digits: number): string {
  const number = Number(text)
  if (!Number.isFinite(number) || number === 0) return text
  const exponent = Number(number.toExponential(digits - 1).split('e')[1])
  if (exponent < -4 || exponent >= digits) return number.toExponential(digits - 1).replace(/\.?0*e([+-])(\d)$/, 'e$10$2').replace(/\.?0*e/, 'e')
  const written = number.toFixed(Math.min(100, Math.max(0, digits - 1 - exponent)))
  return written.includes('.') ? written.replace(/\.?0+$/, '') : written
}

export async function startRedshift({ url, database = 'world', port = 0, apiPort }: { url: string; database?: string; port?: number; apiPort?: number }): Promise<FakeRedshift> {
  const store = await openStore({ url, vendor: 'redshift', more: CATALOGUE })
  const accounts = new Map<string, Account>()
  const lines = new Set<Line>()
  const open = new Set<Socket>()
  const questions: Question[] = []
  const orders: FaultOrder[] = []
  const calls: FakeRedshift['calls'] = []
  const sizes: FakeRedshift['sizes'] = new Map()
  let count = 0
  let numbers = 100_000
  let asleep: { ms: number; awake: Promise<void> | null } | null = null
  const keep = (call: FakeRedshift['calls'][number]) => {
    calls.push(call)
    count++
    if (calls.length > 10_000) calls.shift()
  }

  /** `keeps`: a name in quotes has the capitals with which it is written, because the session is set up so. */
  const sqlThat = (keeps: boolean): VendorSql => ({
    vendor: 'redshift', schema: 'wh_redshift', native: NATIVE.redshift, partFirst: new Set(['dateadd', 'datediff']), typeOf,
    own: new Set([...ownOf('redshift'), ...[...CATALOGUE.matchAll(/create function wh_redshift\.(\w+)\(/g)].map(([, name]) => name!)]),
    nameOf: (name, isQuoted) => (keeps && isQuoted ? name : small(name)),
    placeOf(parts) {
      const names = parts.map(({ name, isQuoted }) => (keeps && isQuoted ? name : small(name)))
      const [name = '', schema = '', inDatabase] = names.toReversed()
      if (names.length > 3 || (inDatabase !== undefined && inDatabase !== database)) return null
      if ((schema === '' || schema === 'pg_catalog') && (LEADER_VIEWS.has(name) || SYSTEM_VIEWS.has(name))) return { schema: 'wh_redshift', name }
      if (schema === 'pg_catalog' || schema === 'wh' || schema === 'wh_redshift' || (schema === '' && /^(?:pg|svv|svl|stl|stv|sys)_/.test(name))) return null
      return { schema, name }
    },
  })
  const [sql, strictSql] = [sqlThat(false), sqlThat(true)]

  class Mistake extends Error {
    constructor(readonly code: string, message: string) {
      super(message)
    }
  }
  function mistakeOf(error: unknown): Mistake {
    if (error instanceof Mistake) return error
    if (error instanceof CannotRead) return new Mistake('42601', /^(?:syntax error|unexpected)/.test(error.message) || error.near !== '' ? `syntax error at or near "${error.near}"` : error.message)
    if (error instanceof UnknownFunction) return new Mistake('42883', `function ${error.message.toLowerCase()}() does not exist`)
    if (error instanceof UnknownType) return new Mistake('42704', `type "${error.message.toLowerCase()}" does not exist`)
    if (error instanceof UnknownTable) return new Mistake('42P01', `relation "${error.message}" does not exist`)
    throw error
  }

  const isOnLeader = ({ schema, name }: Translated['tables'][number]): boolean => schema === 'information_schema' || (schema === 'wh_redshift' && LEADER_VIEWS.has(name))
  /** One statement in the words of the PostgreSQL behind it. */
  function translated(text: string, keeps: boolean): Translated & { isWork: boolean } {
    const found = translate(text, keeps ? strictSql : sql)
    const tokens = tokensOf(text, 'redshift')
    const onLeader = tokens.some((token, at) => token.kind === 'word' && LEADER_FUNCTIONS.has(token.text.toLowerCase()) && tokens[at + 1]?.text === '(') || found.tables.some(isOnLeader)
    const isWork = found.tables.some((table) => !isOnLeader(table))
    if (onLeader && isWork) throw new Mistake('0A000', 'Specified types or functions (one per INFO message) not supported on Redshift tables.')
    return { ...found, isWork }
  }

  const TRANSACTION = /^(?:(?:begin|start\s+transaction)(?:\s+(?:work|transaction))?(?:\s+isolation\s+level\s+(?:serializable|read\s+committed|repeatable\s+read|read\s+uncommitted))?(?:\s+read\s+(?:only|write))?|(?:commit|end|rollback|abort)(?:\s+(?:work|transaction))?)$/i
  const SETTING = /^set\s+(?:(?:session|local)\s+)?(\w+)\s*(?:to|=)\s*(?:'([^']*)'|([\w.-]+))$/i
  /** What goes to the PostgreSQL behind, and what of it is a question. A mistake is a statement that fails there with it, so that the transaction ends as it does here. */
  function rewritten(text: string, keeps: boolean): { text: string; asked: (Translated & { isWork: boolean }) | null; sets: boolean } {
    const line = text.trim().replace(/\s*;$/, '')
    if (line === '' || TRANSACTION.test(line)) return { text: line.replace(/\s+isolation\s+level\s+\w+(?:\s+(?:committed|uncommitted|read))?(?=\s+read\s+(?:only|write)|$)/i, ''), asked: null, sets: false }
    const [, name, inQuotes, bare] = SETTING.exec(line) ?? []
    if (name) return { text: `select wh_redshift.set_config(${textLiteral(name)}, ${textLiteral(inQuotes ?? bare!)}, ${/^set\s+local/i.test(line)})`, asked: null, sets: true }
    const cancel = /^cancel\s+(\d+)(?:\s+'[^']*')?$/i.exec(line)
    if (cancel) return { text: `select wh_redshift.pg_cancel_backend(${cancel[1]})`, asked: null, sets: false }
    try {
      const found = translated(text, keeps)
      const isRead = ['select', 'with', '('].includes(found.verb)
      if (!isRead && !['insert', 'update', 'delete', 'create', 'drop', 'alter', 'truncate'].includes(found.verb)) throw new Mistake('42601', `syntax error at or near "${found.verb}"`)
      const sets = /\bset_config\s*\(/i.test(text)
      return { text: found.text, asked: !sets && !/\bpg_cancel_backend\s*\(/i.test(text) ? found : null, sets }
    } catch (error) {
      const { code, message } = mistakeOf(error)
      const places = Math.max(0, ...[...text.matchAll(/\$(\d+)/g)].map(([, at]) => Number(at)))
      return { text: `select wh.no(${textLiteral(code)}, ${textLiteral(message)}${Array.from({ length: places }, (_, at) => `, $${at + 1}`).join('')})`, asked: null, sets: false }
    }
  }

  const keepsCapitals = ({ set, always }: Line): boolean => /^(?:true|on|1)$/i.test(set.get(CAPITALS) ?? always.get(CAPITALS) ?? '')

  const takeFault = (what: 'CONNECT' | 'QUESTION'): Fault | null => {
    const found = orders.find(({ path, times }) => times > 0 && (path === undefined || path === what))
    if (!found) return null
    if (--found.times <= 0) orders.splice(orders.indexOf(found), 1)
    return found.fault
  }

  // --- a question ---

  /** The question as whoever pays sees it. What it took stands in the list a moment later. */
  function over(line: Line, state: AskedQuestion['state']): void {
    const { question } = line
    if (question === null || isOver(question)) return
    line.question = null
    Object.assign(question, { state, endedAt: Date.now() })
    void (async () => {
      for (const { schema, name } of question.tables) {
        if (schema === 'wh_redshift' || schema === 'information_schema') continue
        const own = [...sizes].find(([table]) => table === `${schema}.${name}` || (schema === '' && table.endsWith(`.${name}`)))?.[1]
        question.readBytes += own?.read ?? (await store.tableOf(schema || 'public', name).catch(() => null))?.bytes ?? 0
      }
      await pause(20)
      const status = { done: 'success', failed: 'failed', canceled: 'canceled', timeout: 'canceled', waiting: 'queued', running: 'running' }[state]
      await store.query('insert into wh.history values ($1, $2, $3, $4, $5, $6, false, $7, $8)', [question.id, question.user, question.label ?? '', line.pid, status, (question.endedAt! - question.beganAt) * 1000, question.readBytes, question.text])
    })().catch(() => {})
  }

  /** True when the machines are there. False when the limit of time was over before. */
  async function awake(line: Line): Promise<boolean> {
    if (asleep === null) return true
    asleep.awake ??= pause(asleep.ms).then(() => { asleep = null })
    const limit = Number(line.set.get('statement_timeout') ?? line.always.get('statement_timeout') ?? 0)
    return await Promise.race([asleep.awake.then(() => true), ...(limit > 0 ? [pause(limit).then(() => false)] : [])])
  }

  // --- from the client ---

  async function fromClient(line: Line, { kind, body }: Message): Promise<void> {
    if (line.isGone) return
    switch (kind) {
      case 'P': case 'Q': {
        const [name, at] = kind === 'P' ? textAt(body, 0) : ['', 0]
        const [text, next] = textAt(body, at)
        const parts = (kind === 'Q' ? statementsOf(text) : [text]).map((one) => rewritten(one, keepsCapitals(line)))
        const asked = parts.find((part) => part.asked !== null)?.asked ?? null
        if (parts.some(({ sets }) => sets)) line.setting.set(name, text)
        else line.setting.delete(name)
        const [, setting, inQuotes, bare] = SETTING.exec(text.trim()) ?? []
        if (setting) line.always.set(setting.toLowerCase(), inQuotes ?? bare!)
        if (asked) {
          const question: Question = { id: String(++numbers), text, label: line.set.get('query_group') ?? line.always.get('query_group') ?? null, user: line.account.name, state: 'waiting', beganAt: Date.now(), endedAt: null, readBytes: 0, tables: asked.tables, isWork: asked.isWork }
          keep({ method: 'QUESTION', path: '/', query: '', body: text })
          line.fault = takeFault('QUESTION')
          if (line.fault === 'unavailable' || line.fault === 'too_many' || line.fault === 'token_over') {
            line.near.end(errorOf('57P01', 'terminating connection due to administrator command', 'FATAL'))
            return gone(line)
          }
          line.question = question
          line.rows = 0
          questions.push(question)
          if (asked.isWork && !(await awake(line))) {
            over(line, 'timeout')
            line.far.write(messageOf(kind, ...(kind === 'P' ? [''] : []), `select wh.no('57014', 'Query (${question.id}) cancelled on user''s request')`, ...(kind === 'P' ? [Buffer.alloc(2)] : [])))
            return
          }
          if (line.isGone) return over(line, 'canceled')
          question.state = 'running'
          if (line.fault === 'broken') {
            over(line, 'failed')
            line.near.destroy()
            return gone(line)
          }
        }
        const statement = parts.map((part) => part.text).join('; ')
        line.far.write(kind === 'P' ? messageOf('P', name, statement, body.subarray(next)) : messageOf('Q', statement))
        return
      }
      case 'B': {
        const { statement, values } = boundValues(body)
        const text = line.setting.get(statement)
        // what is set is known here too: the limit of time for one who waits, and the label
        for (const [, setting, , inQuotes, place] of text?.matchAll(/set_config\s*\(\s*'([^']+)'\s*,\s*('((?:[^']|'')*)'|\$(\d+))/gi) ?? []) line.set.set(setting!.toLowerCase(), inQuotes ?? values[Number(place) - 1] ?? '')
        const named = text === undefined ? null : /set_config\s*\(\s*\$1\s*,\s*\$2/i.exec(text)
        if (named && values[0]) line.set.set(values[0].toLowerCase(), values[1] ?? '')
        break
      }
      case 'X': return gone(line)
    }
    line.far.write(messageOf(kind, body))
  }

  // --- to the client ---

  const ON_MACHINES: ReadonlyArray<readonly [code: string, message: (own: string) => string]> = [
    ['22012', () => 'Divide by zero'],
    ['22P02', (own) => `Invalid digit, Value '${(/: "(.)/.exec(own)?.[1] ?? '?')}', Pos 0, Type: ${/type (\w+)/.exec(own)?.[1] ?? 'Integer'} `],
    ['22003', () => 'Numeric data overflow (result precision)'],
    ['22007', (own) => `Error converting text to ${/type (\w+)/.exec(own)?.[1] ?? 'date'}`],
  ]
  function fromPostgres(line: Line, { kind, body }: Message): Buffer | null {
    const { question } = line
    switch (kind) {
      case 'T': {
        const fields = fieldsOfAnswer(body)
        const digits = Number(line.set.get('extra_float_digits') ?? 0)
        const own = Buffer.from(body)
        line.forms = fields.map(({ type, at }) => {
          if (type === 3802) {
            own.writeInt32BE(SUPER, at)
            // it writes no blanks between the parts
            return (value) => Buffer.from(value.toString().replace(/("(?:[^"\\]|\\.)*")|\s+/g, '$1'))
          }
          // it has no text without a length
          if (type === 25) own.writeInt32BE(1043, at)
          if (type === 17) {
            own.writeInt32BE(VARBYTE, at)
            return (value) => value.subarray(2)
          }
          if (type === 700 || type === 701) return (value) => Buffer.from(withDigits(value.toString(), (type === 700 ? 6 : 15) + digits))
          return null
        })
        if (line.forms.every((form) => form === null)) line.forms = null
        return messageOf('T', own)
      }
      case 'D': {
        line.rows++
        if (question && line.fault === 'lost_page' && line.rows > 100) {
          over(line, 'done')
          line.near.destroy()
          gone(line)
          return null
        }
        if (line.forms === null) break
        return rowOf(valuesAt(body, 0).map((value, at) => (value === null ? null : (line.forms![at]?.(value) ?? value))))
      }
      case 'C': case 'I': {
        if (question === null) break
        const isLost = line.fault === 'lost_answer'
        over(line, 'done')
        if (!isLost) break
        line.near.destroy()
        gone(line)
        return null
      }
      case 'E': {
        const parts = partsOfError(body)
        const [code = '', message = ''] = [parts.get('C'), parts.get('M')]
        if (question) over(line, code !== '57014' ? 'failed' : message.includes('statement timeout') ? 'timeout' : 'canceled')
        if (code === '57014') return errorOf(code, `Query (${question?.id ?? numbers}) cancelled on user's request`)
        const there = question?.isWork ? ON_MACHINES.find(([own]) => own === code) : undefined
        // whatever goes wrong on the machines with the rows has one code
        return there ? errorOf('XX000', there[1](message)) : errorOf(code, message.replace(/^permission denied for table /, 'permission denied for relation '))
      }
      case 'S': {
        const [name] = textAt(body, 0)
        if (name === 'server_version') return messageOf('S', 'server_version', '8.0.2')
        break
      }
      case 'Z': if (body.toString() === 'I') line.set.clear()
    }
    return messageOf(kind, body)
  }

  /** The client is away. A question goes on until it is over. */
  function gone(line: Line): void {
    line.isGone = true
    if (line.question !== null && line.question.state === 'running' && !line.far.destroyed) return
    if (line.question !== null) over(line, 'canceled')
    lines.delete(line)
    line.far.destroy()
    void store.query('delete from wh.sessions where pid = $1', [line.pid]).catch(() => {})
  }

  async function begin(near: Socket, account: Account): Promise<Line> {
    const client = new pg.Client({ connectionString: store.address, options: '-c jit=off', application_name: 'fake-redshift' })
    client.on('error', () => {})
    await client.connect()
    const { processID, connection } = client as unknown as { processID: number; connection: { stream: Socket } }
    await client.query('insert into wh.sessions values ($1, $2) on conflict (pid) do update set name = excluded.name', [processID, account.name])
    const settings = { search_path: 'wh_redshift, pg_catalog, public', TimeZone: 'UTC', DateStyle: 'ISO, YMD', extra_float_digits: '1', bytea_output: 'hex', 'wh.user': account.name, 'wh.database': database }
    await client.query(`set session authorization ${quotedName(store.roleOf(account.name))}; select ${Object.entries(settings).map(([name, value]) => `set_config(${textLiteral(name)}, ${textLiteral(value)}, false)`).join(', ')}`)
    const far = connection.stream
    for (const event of ['data', 'end', 'error', 'close', 'drain']) far.removeAllListeners(event)
    const line: Line = { account, pid: processID, near, far, isGone: false, set: new Map(), always: new Map(), question: null, setting: new Map(), fault: null, rows: 0, forms: null }
    lines.add(line)
    const messages = new Messages()
    far.on('data', (data: Uint8Array) => {
      const out: Buffer[] = []
      for (const message of messages.take(data)) {
        const answer = fromPostgres(line, message)
        // the question goes on, and nothing of it comes back
        if (answer !== null && line.fault !== 'no_answer') out.push(answer)
      }
      if (line.isGone) {
        if (line.question === null) gone(line)
        return
      }
      if (out.length > 0 && !near.write(Buffer.concat(out))) far.pause()
    })
    near.on('drain', () => far.resume())
    far.on('error', () => {})
    far.on('close', () => {
      over(line, 'canceled')
      lines.delete(line)
      near.destroy()
    })
    return line
  }

  // --- somebody comes ---

  function comes(near: Socket): void {
    open.add(near)
    const messages = new Messages(true)
    let line: Line | null = null
    let who: { name: string; database: string; salt: Buffer | null } | null = null
    let work = Promise.resolve()
    const refuse = (code: string, message: string) => void near.end(errorOf(code, message, 'FATAL'))

    async function take(message: Message): Promise<void> {
      if (near.destroyed && line === null) return
      if (line !== null) return await fromClient(line, message)
      const { kind, body } = message
      if (messages.isNew || kind === '') {
        const version = body.readInt32BE(0)
        // an encrypted line, of this kind or the other: there is none
        if (version === 80_877_103 || version === 80_877_104) return void near.write('N')
        if (version !== 196_608) return void near.destroy()
        messages.isNew = false
        const given: string[] = []
        for (let at = 4; body[at] !== 0 && at < body.length; ) {
          const [text, next] = textAt(body, at)
          given.push(text)
          at = next
        }
        const parameters = new Map(given.flatMap((name, at) => (at % 2 === 0 ? [[name, given[at + 1] ?? ''] as const] : [])))
        const name = parameters.get('user') ?? ''
        keep({ method: 'CONNECT', path: `/${parameters.get('database') ?? name}`, query: '', body: name })
        const fault = takeFault('CONNECT')
        if (fault === 'no_answer') return void (who = null)
        if (fault === 'too_many') return refuse('53300', `too many connections for user "${name}"`)
        if (fault === 'unavailable') return refuse('57P03', 'the database system is starting up')
        if (fault !== null) return void near.destroy()
        // a password that a service of AWS gave comes in the open, inside of the encrypted line
        const isLent = /^IAMR?:/.test(name)
        who = { name, database: parameters.get('database') ?? name, salt: isLent ? null : randomBytes(4) }
        near.write(accounts.get(name)?.isDigest ? messageOf('R', 13, randomBytes(8)) : who.salt ? messageOf('R', 5, who.salt) : messageOf('R', 3))
        return
      }
      if (kind !== 'p' || who === null) return void near.destroy()
      const [given] = textAt(body, 0)
      const account = accounts.get(who.name)
      const isRight = account !== undefined && (who.salt === null ? (account.lent.get(given) ?? 0) > Date.now() : account.password !== null && given === `md5${md5(md5(account.password, who.name), who.salt)}`)
      if (!isRight) return refuse('28000', `password authentication failed for user "${who.name}"`)
      if (who.database !== database) return refuse('3D000', `database "${who.database}" does not exist`)
      line = await begin(near, account)
      if (near.destroyed) return gone(line)
      near.write(Buffer.concat([
        messageOf('R', 0),
        ...Object.entries({ server_version: '8.0.2', server_encoding: 'UNICODE', client_encoding: 'UTF8', DateStyle: 'ISO, MDY', TimeZone: 'UTC', integer_datetimes: 'on', session_authorization: who.name, is_superuser: account.isSuper ? 'on' : 'off', server_protocol_version: '0' }).map(([name, value]) => messageOf('S', name, value)),
        messageOf('K', line.pid, randomInt(2 ** 31)), messageOf('Z', Buffer.from('I')),
      ]))
    }

    near.on('data', (data: Uint8Array) => {
      // the first message shows whether the next one has a kind, so each is taken before the next is cut off
      const all = messages.isNew ? [...firstOf(messages, data)] : [...messages.take(data)]
      for (const message of all) {
        work = work.then(() => take(message)).catch((error: unknown) => {
          if (!near.destroyed) console.error('fake redshift:', error)
          near.destroy()
        })
      }
    })
    near.on('error', () => near.destroy())
    near.on('close', () => {
      open.delete(near)
      if (line !== null) gone(line)
    })
  }

  const server = createServer({ noDelay: true }, comes)
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve))

  // --- the services of AWS ---

  const api: FakeRedshift['api'] = { url: '', region: 'eu-central-1', cluster: 'asks', workgroup: 'asks-serverless', keys: [], roles: [], holds: 900 }
  const XML = { 'content-type': 'text/xml' }
  /** https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_sigv-create-signed-request.html, read from the side that checks. */
  function keyOf(call: Call, service: string, no: (status: number, code: string, message: string) => Refusal): AwsKey {
    const said = /^AWS4-HMAC-SHA256 Credential=(\w+)\/(\d{8})\/([a-z0-9-]+)\/([a-z0-9-]+)\/aws4_request, ?SignedHeaders=([a-z0-9;-]+), ?Signature=([0-9a-f]{64})$/.exec(call.headers.authorization ?? '')
    if (!said) throw no(403, 'MissingAuthenticationToken', 'Request is missing Authentication Token')
    const [, id, day, region, forService, names, signature] = said as unknown as string[]
    const key = api.keys.find(({ accessKeyId }) => accessKeyId === id)
    const time = String(call.headers['x-amz-date'] ?? '')
    if (!key || (key.sessionToken !== undefined && call.headers['x-amz-security-token'] !== key.sessionToken)) throw no(403, 'InvalidClientTokenId', 'The security token included in the request is invalid.')
    if (region !== api.region || forService !== service) throw no(403, 'SignatureDoesNotMatch', `Credential should be scoped to a valid region and to the service ${service}.`)
    const at = Date.parse(time.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/, '$1-$2-$3T$4:$5:$6Z'))
    if (!time.startsWith(day!) || !(Math.abs(at - Date.now()) < 5 * 60_000)) throw no(403, 'SignatureDoesNotMatch', 'Signature expired.')
    const signed = names!.split(';')
    if (['host', 'x-amz-date', 'content-type'].some((name) => !signed.includes(name))) throw no(403, 'SignatureDoesNotMatch', 'A header is not signed.')
    const canonical = [call.method, call.path, String(call.query), ...signed.map((name) => `${name}:${String(call.headers[name] ?? '').trim()}`), '', names, sha256(call.text)].join('\n')
    const own = [day!, region!, service, 'aws4_request'].reduce<string | Buffer>((secret, part) => createHmac('sha256', secret).update(part).digest(), `AWS4${key.secretAccessKey}`)
    if (createHmac('sha256', own).update(['AWS4-HMAC-SHA256', time, `${day}/${region}/${service}/aws4_request`, sha256(canonical)].join('\n')).digest('hex') !== signature) throw no(403, 'SignatureDoesNotMatch', 'The request signature we calculated does not match the signature you provided.')
    return key
  }
  /** The account of a role of AWS, which is there from the first time that somebody asks for it. */
  async function lent(role: string): Promise<{ user: string; password: string; until: number }> {
    const user = `IAMR:${role}`
    if (!accounts.has(user)) await makeAccount({ name: user, password: null, isSuper: false, lent: new Map() })
    const [password, until] = [randomBytes(32).toString('base64'), Date.now() + api.holds * 1000]
    accounts.get(user)!.lent.set(password, until)
    return { user, password, until }
  }
  async function answer(call: Call): Promise<Reply> {
    if (call.method === 'GET' && call.path === '/machine') {
      const [key] = api.keys
      return { status: 200, body: { AccessKeyId: key!.accessKeyId, SecretAccessKey: key!.secretAccessKey, Token: key!.sessionToken, Expiration: new Date(Date.now() + 3_600_000).toISOString() } }
    }
    // https://docs.aws.amazon.com/STS/latest/APIReference/API_AssumeRole.html
    if (call.method === 'POST' && call.path === '/sts') {
      const no = (status: number, code: string, message: string) => new Refusal(status, `<ErrorResponse><Error><Code>${code}</Code><Message>${message}</Message></Error></ErrorResponse>`, XML)
      keyOf(call, 'sts', no)
      const form = new URLSearchParams(call.text)
      const role = api.roles.find(({ arn, externalId }) => arn === form.get('RoleArn') && externalId === form.get('ExternalId'))
      if (form.get('Action') !== 'AssumeRole' || !role) throw no(403, 'AccessDenied', 'is not authorized to perform: sts:AssumeRole')
      if (!api.keys.includes(role.gives)) api.keys.push(role.gives)
      const { accessKeyId, secretAccessKey, sessionToken } = role.gives
      return { status: 200, headers: XML, body: `<AssumeRoleResponse><AssumeRoleResult><Credentials><AccessKeyId>${accessKeyId}</AccessKeyId><SecretAccessKey>${secretAccessKey}</SecretAccessKey><SessionToken>${sessionToken}</SessionToken><Expiration>${new Date(Date.now() + 3_600_000).toISOString()}</Expiration></Credentials></AssumeRoleResult></AssumeRoleResponse>` }
    }
    if (call.method !== 'POST' || call.path !== '/') return { status: 404, headers: XML, body: '<ErrorResponse><Error><Code>NotFound</Code></Error></ErrorResponse>' }
    const target = call.headers['x-amz-target']
    if (target !== undefined) {
      const no = (status: number, code: string, message: string) => new Refusal(status, { __type: code, message }, { 'content-type': 'application/x-amz-json-1.1' })
      if (target !== 'RedshiftServerless.GetCredentials' || call.headers['content-type'] !== 'application/x-amz-json-1.1') throw no(400, 'UnknownOperationException', '')
      const key = keyOf(call, 'redshift-serverless', no)
      const { workgroupName, dbName, durationSeconds = 900 } = JSON.parse(call.text) as Record<string, unknown>
      if (!isText(workgroupName) || !/^[a-z0-9-]{3,64}$/.test(workgroupName) || !(Number(durationSeconds) >= 900 && Number(durationSeconds) <= 3_600)) throw no(400, 'ValidationException', 'Invalid request.')
      if (!key.mayAsk) throw no(400, 'AccessDeniedException', `User: arn:aws:sts::123456789012:assumed-role/${key.role}/x is not authorized to perform: redshift-serverless:GetCredentials`)
      if (workgroupName !== api.workgroup) throw no(400, 'ResourceNotFoundException', `Workgroup ${workgroupName} not found`)
      if (dbName !== undefined && !isText(dbName)) throw no(400, 'ValidationException', 'dbName')
      const { user, password, until } = await lent(key.role)
      return { status: 200, headers: { 'content-type': 'application/x-amz-json-1.1' }, body: { dbUser: user, dbPassword: password, expiration: until / 1000, nextRefreshTime: (until - 60_000) / 1000 } }
    }
    const no = (status: number, code: string, message: string) => new Refusal(status, `<ErrorResponse xmlns="http://redshift.amazonaws.com/doc/2012-12-01/"><Error><Type>Sender</Type><Code>${code}</Code><Message>${message}</Message></Error><RequestId>1</RequestId></ErrorResponse>`, XML)
    const form = new URLSearchParams(call.text)
    const key = keyOf(call, 'redshift', no)
    if (form.get('Action') !== 'GetClusterCredentialsWithIAM' || form.get('Version') !== '2012-12-01') throw no(400, 'InvalidAction', 'Could not find operation')
    if (!key.mayAsk) throw no(403, 'AccessDenied', `User: arn:aws:sts::123456789012:assumed-role/${key.role}/x is not authorized to perform: redshift:GetClusterCredentialsWithIAM`)
    if (form.get('ClusterIdentifier') !== api.cluster) throw no(404, 'ClusterNotFound', `Cluster ${form.get('ClusterIdentifier')} not found.`)
    const seconds = Number(form.get('DurationSeconds') ?? 900)
    if (!(seconds >= 900 && seconds <= 3_600)) throw no(400, 'InvalidParameterValue', 'DurationSeconds must be between 900 and 3600.')
    const { user, password, until } = await lent(key.role)
    return { status: 200, headers: XML, body: `<GetClusterCredentialsWithIAMResponse xmlns="http://redshift.amazonaws.com/doc/2012-12-01/"><GetClusterCredentialsWithIAMResult><DbUser>${user}</DbUser><DbPassword>${password}</DbPassword><Expiration>${new Date(until).toISOString()}</Expiration></GetClusterCredentialsWithIAMResult><ResponseMetadata><RequestId>1</RequestId></ResponseMetadata></GetClusterCredentialsWithIAMResponse>` }
  }
  const http = await startHttp({
    ...(apiPort !== undefined && { port: apiPort }),
    answer,
    faultBody: (fault) => ({
      too_many: { status: 400, headers: XML, body: '<ErrorResponse><Error><Type>Sender</Type><Code>Throttling</Code><Message>Rate exceeded</Message></Error></ErrorResponse>' },
      unavailable: { status: 503, headers: XML, body: '<ErrorResponse><Error><Code>ServiceUnavailable</Code></Error></ErrorResponse>' },
      broken: { status: 500, headers: XML, body: '<ErrorResponse><Error><Code>InternalFailure</Code></Error></ErrorResponse>' },
      token_over: { status: 403, headers: XML, body: '<ErrorResponse><Error><Code>ExpiredToken</Code><Message>The security token included in the request is expired</Message></Error></ErrorResponse>' },
    })[fault],
  })
  api.url = http.url

  // --- what an administrator does ---

  async function makeAccount(account: Account): Promise<void> {
    accounts.set(account.name, account)
    await makeIdentity(account.name, 'user')
    await store.query(`alter role ${quotedName(store.roleOf(account.name))} login ${account.isSuper ? 'superuser' : ''}`)
  }
  async function makeIdentity(name: string, kind: 'user' | 'group' | 'role'): Promise<void> {
    await store.makeRole(name)
    await store.query('insert into wh.grantees values ($1, $2)', [name, kind])
  }

  const NAME = '(?:"(?:[^"]|"")+"|[\\w$]+)'
  const PATH = `(${NAME}(?:\\.${NAME})*)`
  const plain = (name: string) => small(name.startsWith('"') ? name.slice(1, -1).replaceAll('""', '"') : name)
  /** The name of an account keeps its capitals in quotes, as the one of a role of AWS has some. */
  const called = (name: string) => (name.startsWith('"') ? name.slice(1, -1).replaceAll('""', '"') : name.toLowerCase())
  const partsOf = (path: string) => [...path.matchAll(new RegExp(NAME, 'g'))].map(([name]) => plain(name))
  const pathOf = (path: string) => partsOf(path).map(quotedName).join('.')
  const goodPassword = (password: string): string => {
    if (password.length < 8 || password.length > 64 || !/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/\d/.test(password)) throw new Mistake('22023', 'Password must be between 8 and 64 characters, with an uppercase letter, a lowercase letter and a number')
    return password
  }
  const grantee = (kind: string | undefined, name: string): { sql: string; name: string } => {
    const own = called(name)
    return kind === undefined && own === 'public' ? { sql: 'public', name: 'public' } : { sql: quotedName(store.roleOf(own)), name: own }
  }
  const RIGHTS_OF_POSTGRES = ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'REFERENCES', 'TRUNCATE']
  const LINES: Array<[RegExp, (found: string[]) => Promise<unknown>]> = [
    [new RegExp(`^create user (${NAME}) (?:with )?password (?:'([^']+)'|(disable))( createuser)?(?: in group (${NAME}))?$`, 'i'), async ([, name, password, , isSuper, group]) => {
      await makeAccount({ name: called(name!), password: password === undefined ? null : goodPassword(password.replace(/^sha256\|/, '')), isDigest: password?.startsWith('sha256|'), isSuper: isSuper !== undefined, lent: new Map() })
      if (group) await store.query(`grant ${quotedName(store.roleOf(called(group)))} to ${quotedName(store.roleOf(called(name!)))}`)
    }],
    [new RegExp(`^alter user (${NAME}) (?:with )?password '([^']+)'$`, 'i'), async ([, name, password]) => { accounts.get(called(name!))!.password = goodPassword(password!) }],
    [new RegExp(`^create (group|role) (${NAME})$`, 'i'), ([, kind, name]) => makeIdentity(called(name!), kind!.toLowerCase() as 'group' | 'role')],
    [new RegExp(`^alter group (${NAME}) add user (${NAME})$`, 'i'), ([, group, name]) => store.query(`grant ${quotedName(store.roleOf(called(group!)))} to ${quotedName(store.roleOf(called(name!)))}`)],
    [new RegExp(`^grant role (${NAME}) to (?:role )?(${NAME})$`, 'i'), ([, role, name]) => store.query(`grant ${quotedName(store.roleOf(called(role!)))} to ${quotedName(store.roleOf(called(name!)))}`)],
    [new RegExp(`^(create|drop) schema (${NAME})( cascade)?$`, 'i'), ([, verb, name, more = '']) => store.query(`${verb} schema ${quotedName(plain(name!))}${more}`)],
    // a right that holds for the tables that come later too
    [new RegExp(`^grant ([\\w, ]+) for tables in (?:schema (${NAME})|database (${NAME})) to (?:(role|group) )?(${NAME})$`, 'i'), async ([, rights, schema, , kind, name]) => {
      const to = grantee(kind, name!)
      for (const right of rights!.toUpperCase().split(/\s*,\s*/)) {
        await store.query('insert into wh.granted values ($1, $2, null, $3, $4)', [schema === undefined ? 'DATABASE TABLES' : 'TABLES', schema === undefined ? null : plain(schema), right, to.name])
        if (schema !== undefined && RIGHTS_OF_POSTGRES.includes(right)) await store.query(`grant ${right} on all tables in schema ${quotedName(plain(schema))} to ${to.sql}; alter default privileges in schema ${quotedName(plain(schema))} grant ${right} on tables to ${to.sql}`)
      }
    }],
    [new RegExp(`^grant ([\\w, ]+) on all tables in schema (${NAME}) to (?:(role|group) )?(${NAME})$`, 'i'), ([, rights, schema, kind, name]) => store.query(`grant ${rights} on all tables in schema ${quotedName(plain(schema!))} to ${grantee(kind, name!).sql}`)],
    [new RegExp(`^alter default privileges in schema (${NAME}) grant ([\\w, ]+) on tables to (?:(role|group) )?(${NAME})$`, 'i'), ([, schema, rights, kind, name]) => store.query(`alter default privileges in schema ${quotedName(plain(schema!))} grant ${rights} on tables to ${grantee(kind, name!).sql}`)],
    [new RegExp(`^(grant|revoke) ([\\w, ]+) on schema (${NAME}) (?:to|from) (?:(role|group) )?(${NAME})$`, 'i'), ([, verb, rights, schema, kind, name]) => store.query(`${verb} ${rights} on schema ${quotedName(plain(schema!))} ${/grant/i.test(verb!) ? 'to' : 'from'} ${grantee(kind, name!).sql}`)],
    [new RegExp(`^grant ([\\w, ]+) on database (${NAME}) to (?:(role|group) )?(${NAME})$`, 'i'), async ([, rights, , kind, name]) => {
      for (const right of rights!.toUpperCase().split(/\s*,\s*/)) await store.query("insert into wh.granted values ('DATABASE', null, null, $1, $2)", [right, grantee(kind, name!).name])
    }],
    [new RegExp(`^grant ([\\w, ]+) on (?:table )?${PATH} to (?:(role|group) )?(${NAME})$`, 'i'), async ([, rights, path, kind, name]) => {
      const to = grantee(kind, name!)
      for (const right of rights!.toUpperCase().split(/\s*,\s*/)) {
        if (RIGHTS_OF_POSTGRES.includes(right) || right === 'ALL') await store.query(`grant ${right} on ${pathOf(path!)} to ${to.sql}`)
        else await store.query("insert into wh.granted values ('RELATION', $1, $2, $3, $4)", [...partsOf(path!), right, to.name])
      }
    }],
    // of the system: `grant drop table to role x`
    [new RegExp(`^grant ([\\w, ]+) to role (${NAME})$`, 'i'), async ([, rights, name]) => {
      for (const right of rights!.toUpperCase().split(/\s*,\s*/)) await store.query("insert into wh.granted values ('SYSTEM', null, null, $1, $2)", [right, called(name!)])
    }],
    [new RegExp(`^alter table ${PATH} owner to (${NAME})$`, 'i'), ([, path, name]) => store.query(`alter table ${pathOf(path!)} owner to ${quotedName(store.roleOf(called(name!)))}`)],
    [new RegExp(`^comment on (table|column) ${PATH} is '((?:[^']|'')*)'$`, 'i'), ([, what, path, text]) => store.query(`comment on ${what} ${pathOf(path!)} is '${text}'`)],
    // somebody has counted the rows
    [new RegExp(`^analyze ${PATH}$`, 'i'), ([, path]) => store.query(`analyze ${pathOf(path!)}`)],
  ]

  async function run(text: string, values: ReadonlyArray<string | number | null> = [], keeps = false): Promise<Array<Record<string, unknown>>> {
    const all = statementsOf(text)
    if (all.length > 1) {
      let last: Array<Record<string, unknown>> = []
      let isKept = keeps
      for (const one of all) {
        const [, name, , value] = SETTING.exec(one.trim()) ?? []
        if (name === CAPITALS) isKept = value === 'true'
        else last = await run(one, [], isKept)
      }
      return last
    }
    const line = text.trim().replace(/;$/, '')
    for (const [form, work] of LINES) {
      const found = form.exec(line)
      if (!found) continue
      await work(found)
      return []
    }
    const late = /^(create view [\s\S]+) with no schema binding$/i.exec(line)
    const filled = (late?.[1] ?? line).replace(/'(?:[^']|'')*'|"(?:[^"]|"")*"|\$(\d+)/g, (all, place?: string) => {
      const value = place === undefined ? undefined : values[Number(place) - 1]
      return value === undefined ? all : value === null ? 'null' : typeof value === 'number' ? String(value) : textLiteral(value).replaceAll('\\', '\\\\')
    })
    const found = translated(filled, keeps)
    const { fields, rows } = await store.begin(found, { role: null, context: { user: 'admin', database }, path: 'wh_redshift, pg_catalog, public' }).answer
    if (late) await store.query('insert into wh.late select $1::regclass', [`${quotedName(found.target!.schema || 'public')}.${quotedName(found.target!.name)}`])
    return rows.map((row) => Object.fromEntries(row.map((value, at) => [fields[at]!.name, value])))
  }

  return {
    host: '127.0.0.1',
    port: (server.address() as AddressInfo).port,
    database,
    api,
    // over the line first, and then those of the two services
    get calls() { return [...calls, ...http.calls] },
    called: () => count + http.called(),
    store: {
      query: store.query,
      async working() {
        const [row] = await store.query("select count(*) as n from pg_stat_activity where datname = current_database() and state = 'active' and application_name = 'fake-redshift'")
        return Number(row!.n)
      },
    },
    run,
    questions: () => questions.map(({ id, text, label, user, state, beganAt, endedAt, readBytes }) => ({ id, text, label, user, state, beganAt, endedAt, readBytes })),
    sizes,
    order(order) {
      if (order.path !== undefined && /^(?:POST|GET) /.test(order.path)) http.order(order)
      else orders.push({ ...order })
    },
    settle() {
      orders.splice(0)
      http.settle()
    },
    sleep: (ms) => { asleep = ms === 0 ? null : { ms, awake: null } },
    forget: () => { for (const { lent: passwords } of accounts.values()) passwords.clear() },
    signOut: () => { for (const { near } of [...lines]) near.destroy() },
    async close() {
      for (const { near, far } of [...lines]) (near.destroy(), far.destroy())
      for (const socket of open) socket.destroy()
      await new Promise((resolve) => server.close(resolve))
      await http.close()
      await store.close()
    },
  }
}

/** The messages of somebody who has just come: the first ones have no kind, and the one that says who comes is the last of these. */
function* firstOf(messages: Messages, data: Uint8Array): Generator<Message> {
  for (const message of messages.take(data)) {
    yield message
    if (message.body.length >= 4 && message.body.readInt32BE(0) === 196_608) messages.isNew = false
  }
}
