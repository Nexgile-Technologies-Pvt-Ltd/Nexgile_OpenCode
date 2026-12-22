-- Nexgile database export for Oracle Database 11.2 or later. Guide: docs/cloud/database-export.md
--
-- What it does      reads the data dictionary and writes the definitions of tables, views, packages, procedures, functions,
--                   triggers, types, sequences, synonyms and jobs to ONE text file, which you can read before you hand it on.
-- What it does not  it never reads a row of your tables, and it changes nothing: it runs in a read-only transaction.
-- What it needs     CREATE SESSION and the role SELECT_CATALOG_ROLE. Without the role it writes what the login can see, and says so.
--
--   sqlplus -S -L <user>@//<host>:1521/<service> @oracle.sql                     every schema that is not Oracle's own
--   sqlplus -S -L <user>@//<host>:1521/<service> @oracle.sql SALES,HR            these schemas only (names as the dictionary has them)
--   sqlplus -S -L <user>@//<host>:1521/<service> @oracle.sql SALES shop.txt      another file (default: nexgile-export.txt)
--
-- Set NLS_LANG to .AL32UTF8 first (Windows: set NLS_LANG=.AL32UTF8), or letters such as é come out wrong.
-- The file: a line that starts with "@@" says what follows (JSON), "|" is a line of its text, "+" goes on with the line before.

whenever sqlerror continue
set echo off feedback off heading off verify off termout off pagesize 0 linesize 32767 trimspool on trimout on tab off wrap on
set long 100000000 longchunksize 32767 arraysize 500 colsep '' sqlblanklines on serveroutput on size unlimited format wrapped
set transaction read only;

-- the two words after the file name may be left out
column 1 new_value 1 noprint
column 2 new_value 2 noprint
select null "1", null "2" from dual where 1 = 0;
column a_schemas new_value schemas noprint
column a_file new_value file noprint
column a_views new_value views noprint
column a_maintained new_value maintained noprint
select '&1' a_schemas, nvl('&2', 'nexgile-export.txt') a_file from dual;
-- the views of the whole database when the login may read them, else those of what it can use
select case when count(*) = 0 then 'all' else 'dba' end a_views from all_views where owner = 'SYS' and view_name = 'DBA_SOURCE';
-- 12.1 and later say themselves which schemas are Oracle's own
select case when count(*) = 0 then q'[username not in ('SYS', 'SYSTEM', 'OUTLN', 'DBSNMP', 'XDB', 'CTXSYS', 'MDSYS', 'MDDATA', 'ORDSYS', 'ORDPLUGINS', 'ORDDATA', 'OLAPSYS', 'WMSYS', 'EXFSYS', 'SYSMAN', 'MGMT_VIEW', 'APPQOSSYS', 'ORACLE_OCM', 'SI_INFORMTN_SCHEMA', 'DIP', 'ANONYMOUS', 'XS$NULL', 'FLOWS_FILES', 'OWBSYS', 'OWBSYS_AUDIT') and username not like 'APEX\_%' escape '\']'
  else q'[oracle_maintained = 'N']' end a_maintained from all_tab_columns where owner = 'SYS' and table_name = 'ALL_USERS' and column_name = 'ORACLE_MAINTAINED';
define own = "(select username from all_users where &maintained and ('&schemas' is null or instr(',' || '&schemas' || ',', ',' || username || ',') > 0))"
-- a table of the application: not a part of another object, not in the recycle bin
define is_table = "t.owner in &own and t.nested = 'NO' and t.secondary = 'N' and nvl(t.iot_type, 'IOT') = 'IOT' and t.dropped = 'NO' and not exists (select 1 from &views._mviews m where m.owner = t.owner and m.container_name = t.table_name) and not exists (select 1 from &views._mview_logs l where l.log_owner = t.owner and l.log_table = t.table_name)"

set termout on
prompt Reading the data dictionary (read only) ...
set termout off
spool &file

column mark format a1
column text format a32000
select '@@ {"format":"nexgile-db-export","version":1,"database":"oracle","server":"' || (select max(version) from product_component_version where product like 'Oracle%') || '","name":"' || sys_context('userenv', 'db_name')
  || '","time":"' || to_char(sys_extract_utc(systimestamp), 'YYYY-MM-DD"T"HH24:MI:SS"Z"') || '"}' text from dual;
select '@@ {"missing":"every object","reason":"The login has no SELECT_CATALOG_ROLE, so Oracle shows it only the objects it owns or may use, and of a package only its head. GRANT SELECT_CATALOG_ROLE TO <login>"}' text from dual where '&views' = 'all';

-- ---- tables, with their columns, keys, checks, indexes and comments --------------------------------------------------------
declare
  failed varchar2(4000);
  text clob;
  function j(s varchar2) return varchar2 is begin return '"' || replace(replace(replace(replace(replace(s, '\', '\\'), '"', '\"'), chr(10), '\n'), chr(13), '\r'), chr(9), '\t') || '"'; end;
  function q(s varchar2) return varchar2 is begin return '''' || replace(s, '''', '''''') || ''''; end;
  procedure put(t clob) is
    pos pls_integer := 1; line_end pls_integer; size_ pls_integer := dbms_lob.getlength(t); mark varchar2(1);
  begin
    while pos <= size_ loop
      line_end := dbms_lob.instr(t, chr(10), pos);
      if line_end = 0 then line_end := size_ + 1; end if;
      mark := '|';
      loop
        dbms_output.put_line(mark || rtrim(dbms_lob.substr(t, least(line_end - pos, 8000), pos), chr(13)));
        pos := pos + least(line_end - pos, 8000); mark := '+';
        exit when pos >= line_end;
      end loop;
      pos := line_end + 1;
    end loop;
  end;
  procedure setting(name varchar2, on_ boolean) is begin dbms_metadata.set_transform_param(dbms_metadata.session_transform, name, on_); exception when others then null; end;
begin
  setting('STORAGE', false); setting('SEGMENT_ATTRIBUTES', false); setting('TABLESPACE', false); setting('SQLTERMINATOR', true); setting('PRETTY', true);
  setting('CONSTRAINTS', true); setting('REF_CONSTRAINTS', true); setting('CONSTRAINTS_AS_ALTER', false); setting('PARTITIONING', false);
  for t in (select t.owner, t.table_name, t.partitioned from &views._tables t
            where &is_table
            order by t.owner, t.table_name) loop
    begin
      -- where the numbering of an identity column stands is not a definition
      text := regexp_replace(ltrim(dbms_metadata.get_ddl('TABLE', t.table_name, t.owner), chr(10) || ' '), ' START WITH [0-9]+', '');
      dbms_output.put_line('@@ {"kind":"table","schema":' || j(t.owner) || ',"name":' || j(t.table_name) || '}');
      put(text);
      if t.partitioned = 'YES' then
        for p in (select lower(p.partitioning_type) as how from &views._part_tables p where p.owner = t.owner and p.table_name = t.table_name) loop
          dbms_output.put('|-- partitioned by ' || p.how || ' (');
          for c in (select c.column_name, c.column_position from &views._part_key_columns c where c.owner = t.owner and c.name = t.table_name and c.object_type = 'TABLE' order by c.column_position) loop
            dbms_output.put(case when c.column_position > 1 then ', ' end || '"' || c.column_name || '"');
          end loop;
          dbms_output.put_line('); the bounds are left out');
        end loop;
      end if;
      for i in (select i.owner, i.index_name, i.uniqueness, i.index_type from &views._indexes i
                where i.table_owner = t.owner and i.table_name = t.table_name and i.index_type <> 'LOB'
                  and not exists (select 1 from &views._constraints k where k.owner = i.table_owner and k.table_name = i.table_name and k.index_name = i.index_name and k.constraint_type in ('P', 'U'))
                order by i.owner, i.index_name) loop
        text := 'create ' || case when i.uniqueness = 'UNIQUE' then 'unique ' end || case when i.index_type like '%BITMAP%' then 'bitmap ' end || 'index "' || i.owner || '"."' || i.index_name || '" on "' || t.owner || '"."' || t.table_name || '" (';
        for c in (select c.column_name, c.column_position, c.descend, e.column_expression from &views._ind_columns c
                  left join &views._ind_expressions e on e.index_owner = c.index_owner and e.index_name = c.index_name and e.column_position = c.column_position
                  where c.index_owner = i.owner and c.index_name = i.index_name order by c.column_position) loop
          text := text || case when c.column_position > 1 then ', ' end;
          if c.column_expression is null then text := text || '"' || c.column_name || '"'; else text := text || c.column_expression; end if;
          if c.descend = 'DESC' then text := text || ' desc'; end if;
        end loop;
        put(text || ');');
      end loop;
      for c in (select c.comments from &views._tab_comments c where c.owner = t.owner and c.table_name = t.table_name and c.comments is not null) loop
        put('comment on table "' || t.owner || '"."' || t.table_name || '" is ' || q(c.comments) || ';');
      end loop;
      for c in (select c.column_name, c.comments from &views._col_comments c join &views._tab_columns n on n.owner = c.owner and n.table_name = c.table_name and n.column_name = c.column_name
                where c.owner = t.owner and c.table_name = t.table_name and c.comments is not null order by n.column_id) loop
        put('comment on column "' || t.owner || '"."' || t.table_name || '"."' || c.column_name || '" is ' || q(c.comments) || ';');
      end loop;
    exception when others then
      failed := replace(replace(sqlerrm, chr(10), ' '), '"', '''');
      dbms_output.put_line('@@ {"kind":"table","schema":' || j(t.owner) || ',"name":' || j(t.table_name) || ',"unreadable":' || j('no right to see it: SELECT_CATALOG_ROLE (' || failed || ')') || '}');
    end;
  end loop;
exception when others then
  dbms_output.put_line('@@ {"missing":"table","reason":' || j(sqlerrm) || '}');
end;
/

-- ---- views and materialized views --------------------------------------------------------------------------------------------
declare
  text clob;
  body varchar2(32767);
  function j(s varchar2) return varchar2 is begin return '"' || replace(replace(replace(replace(replace(s, '\', '\\'), '"', '\"'), chr(10), '\n'), chr(13), '\r'), chr(9), '\t') || '"'; end;
  function q(s varchar2) return varchar2 is begin return '''' || replace(s, '''', '''''') || ''''; end;
  procedure put(t clob) is
    pos pls_integer := 1; line_end pls_integer; size_ pls_integer := dbms_lob.getlength(t); mark varchar2(1);
  begin
    while pos <= size_ loop
      line_end := dbms_lob.instr(t, chr(10), pos);
      if line_end = 0 then line_end := size_ + 1; end if;
      mark := '|';
      loop
        dbms_output.put_line(mark || rtrim(dbms_lob.substr(t, least(line_end - pos, 8000), pos), chr(13)));
        pos := pos + least(line_end - pos, 8000); mark := '+';
        exit when pos >= line_end;
      end loop;
      pos := line_end + 1;
    end loop;
  end;
  procedure comments(owner_ varchar2, name_ varchar2) is
  begin
    for c in (select c.comments from &views._tab_comments c where c.owner = owner_ and c.table_name = name_ and c.comments is not null and c.comments not like 'snapshot table for snapshot%') loop
      put('comment on table "' || owner_ || '"."' || name_ || '" is ' || q(c.comments) || ';');
    end loop;
    for c in (select c.column_name, c.comments from &views._col_comments c join &views._tab_columns n on n.owner = c.owner and n.table_name = c.table_name and n.column_name = c.column_name
              where c.owner = owner_ and c.table_name = name_ and c.comments is not null order by n.column_id) loop
      put('comment on column "' || owner_ || '"."' || name_ || '"."' || c.column_name || '" is ' || q(c.comments) || ';');
    end loop;
  end;
begin
  for v in (select v.owner, v.view_name, v.text_length from &views._views v where v.owner in &own order by v.owner, v.view_name) loop
    begin
      if v.text_length > 32000 then
        text := ltrim(dbms_metadata.get_ddl('VIEW', v.view_name, v.owner), chr(10) || ' ');
      else
        select x.text into body from &views._views x where x.owner = v.owner and x.view_name = v.view_name;
        text := 'create or replace view "' || v.owner || '"."' || v.view_name || '" (';
        for c in (select c.column_name, c.column_id from &views._tab_columns c where c.owner = v.owner and c.table_name = v.view_name order by c.column_id) loop
          text := text || case when c.column_id > 1 then ', ' end || '"' || c.column_name || '"';
        end loop;
        text := text || ') as' || chr(10) || body || ';';
      end if;
      dbms_output.put_line('@@ {"kind":"view","schema":' || j(v.owner) || ',"name":' || j(v.view_name) || '}');
      put(text);
      comments(v.owner, v.view_name);
    exception when others then
      dbms_output.put_line('@@ {"kind":"view","schema":' || j(v.owner) || ',"name":' || j(v.view_name) || ',"unreadable":' || j(sqlerrm) || '}');
    end;
  end loop;
  for v in (select m.owner, m.mview_name, m.container_name, m.query_len, m.query, lower(m.refresh_method) as how, lower(m.refresh_mode) as mode_ from &views._mviews m where m.owner in &own order by m.owner, m.mview_name) loop
    begin
      dbms_output.put_line('@@ {"kind":"materialized view","schema":' || j(v.owner) || ',"name":' || j(v.mview_name) || '}');
      text := 'create materialized view "' || v.owner || '"."' || v.mview_name || '" refresh ' || v.how || ' on ' || v.mode_ || ' as' || chr(10);
      body := v.query;
      text := text || body || ';';
      put(text);
      comments(v.owner, v.container_name);
    end;
  end loop;
exception when others then
  dbms_output.put_line('@@ {"missing":"view and materialized view","reason":' || j(sqlerrm) || '}');
end;
/

-- ---- packages, procedures, functions, triggers and types: their own text, line by line -------------------------------------------
with unit as (
  select s.owner, s.type, s.name, lower(s.type) as kind, g.table_name as on_, g.status,
    case when regexp_like(s.text, '^\s*(procedure|function|package|package body|type|type body)\s+("[^"]+"|\S+)\s+wrapped\s*$', 'im') then 1 else 0 end as wrapped
  from &views._source s left join &views._triggers g on s.type = 'TRIGGER' and g.owner = s.owner and g.trigger_name = s.name
  where s.line = 1 and s.owner in &own and s.type in ('PACKAGE', 'PACKAGE BODY', 'PROCEDURE', 'FUNCTION', 'TRIGGER', 'TYPE', 'TYPE BODY') and s.name not like 'BIN$%'
)
select mark, text from (
  select u.owner, u.type, u.name, 0 as line, '@' as mark,
    '@ {"kind":"' || u.kind || '","schema":"' || replace(replace(u.owner, '\', '\\'), '"', '\"') || '","name":"' || replace(replace(u.name, '\', '\\'), '"', '\"') || '"'
      || case when u.on_ is not null then ',"on":"' || replace(replace(u.on_, '\', '\\'), '"', '\"') || '"' end || case when u.wrapped = 1 then ',"unreadable":"wrapped"' end || '}' as text
  from unit u
  union all
  select s.owner, s.type, s.name, s.line, '|', case when s.line = 1 and lengthb(s.text) < 3900 then 'create or replace ' || ltrim(rtrim(s.text, chr(10) || chr(13))) else rtrim(s.text, chr(10) || chr(13)) end
  from &views._source s join unit u on u.owner = s.owner and u.type = s.type and u.name = s.name and u.wrapped = 0
  union all
  select u.owner, u.type, u.name, 1e9, '|', '-- the trigger is switched off' from unit u where u.status = 'DISABLED'
) order by type, owner, name, line;

-- ---- sequences, synonyms, the names of linked databases, and scheduled jobs -----------------------------------------------------------
declare
  text varchar2(32767);
  function j(s varchar2) return varchar2 is begin return '"' || replace(replace(replace(replace(replace(s, '\', '\\'), '"', '\"'), chr(10), '\n'), chr(13), '\r'), chr(9), '\t') || '"'; end;
  function q(s varchar2) return varchar2 is begin return '''' || replace(s, '''', '''''') || ''''; end;
  procedure put(t varchar2) is begin dbms_output.put_line('|' || replace(replace(t, chr(13) || chr(10), chr(10)), chr(10), chr(10) || '|')); end;
begin
  -- how a sequence counts, never where it stands
  for s in (select * from &views._sequences s where s.sequence_owner in &own and s.sequence_name not like 'ISEQ$$\_%' escape '\' order by s.sequence_owner, s.sequence_name) loop
    dbms_output.put_line('@@ {"kind":"sequence","schema":' || j(s.sequence_owner) || ',"name":' || j(s.sequence_name) || '}');
    put('create sequence "' || s.sequence_owner || '"."' || s.sequence_name || '" increment by ' || s.increment_by || ' minvalue ' || s.min_value || ' maxvalue ' || s.max_value || ' cache ' || s.cache_size
      || case when s.cycle_flag = 'Y' then ' cycle' end || case when s.order_flag = 'Y' then ' order' end || ';');
  end loop;
  for s in (select * from &views._synonyms s where s.owner in &own or (s.owner = 'PUBLIC' and s.table_owner in &own) order by s.owner, s.synonym_name) loop
    dbms_output.put_line('@@ {"kind":"synonym","schema":' || j(s.owner) || ',"name":' || j(s.synonym_name) || '}');
    put('create ' || case when s.owner = 'PUBLIC' then 'public synonym ' else 'synonym "' || s.owner || '".' end || '"' || s.synonym_name || '" for ' || case when s.table_owner is not null then '"' || s.table_owner || '".' end
      || '"' || s.table_name || '"' || case when s.db_link is not null then '@' || s.db_link end || ';');
  end loop;
  for l in (select l.owner, l.db_link from &views._db_links l where l.owner in &own or l.owner = 'PUBLIC' order by l.owner, l.db_link) loop
    dbms_output.put_line('@@ {"kind":"linked database","schema":' || j(l.owner) || ',"name":' || j(l.db_link) || '}');
    put('create ' || case when l.owner = 'PUBLIC' then 'public ' end || 'database link ' || l.db_link || ';' || chr(10) || '-- its address and login are left out');
  end loop;
  for s in (select s.owner, s.job_name, s.job_type, s.job_action, s.program_owner, s.program_name, s.schedule_owner, s.schedule_name, s.repeat_interval, s.enabled, s.comments
            from &views._scheduler_jobs s where s.owner in &own order by s.owner, s.job_name) loop
    dbms_output.put_line('@@ {"kind":"scheduled job","schema":' || j(s.owner) || ',"name":' || j(s.job_name) || '}');
    put('-- ' || lower(nvl(s.job_type, 'the program ' || s.program_owner || '.' || s.program_name)) || ', ' || case when s.enabled = 'TRUE' then 'switched on' else 'switched off' end
      || case when s.repeat_interval is not null then ', ' || s.repeat_interval end || case when s.schedule_name is not null then ', the schedule ' || s.schedule_owner || '.' || s.schedule_name end
      || case when s.comments is not null then chr(10) || '-- ' || replace(s.comments, chr(10), ' ') end || chr(10) || s.job_action);
  end loop;
  for s in (select s.job, s.schema_user, s.what, s.interval, s.broken from &views._jobs s where s.schema_user in &own order by s.job) loop
    dbms_output.put_line('@@ {"kind":"scheduled job","schema":' || j(s.schema_user) || ',"name":' || j('job ' || s.job) || '}');
    put('-- dbms_job, ' || case when s.broken = 'Y' then 'switched off' else 'switched on' end || ', ' || s.interval || chr(10) || s.what);
  end loop;
exception when others then
  dbms_output.put_line('@@ {"missing":"sequence, synonym, linked database and scheduled job","reason":' || j(sqlerrm) || '}');
end;
/

-- ---- the end: how many of each the catalogue has ------------------------------------------------------------------------------------------
declare
  total varchar2(4000);
  inside varchar2(4000);
  procedure add(kind varchar2, n pls_integer) is begin total := total || case when total is not null then ',' end || '"' || kind || '":' || n; end;
  procedure part(kind varchar2, n pls_integer) is begin inside := inside || case when inside is not null then ',' end || '"' || kind || '":' || n; end;
begin
  for c in (select k.type, (select count(*) from &views._objects o where o.owner in &own and o.object_type = k.type and o.object_name not like 'BIN$%' and o.object_name not like 'ISEQ$$\_%' escape '\' and o.secondary = 'N') as n
            from (select 'VIEW' as type from dual union all select 'PACKAGE' from dual union all select 'PACKAGE BODY' from dual union all select 'PROCEDURE' from dual union all select 'FUNCTION' from dual
                  union all select 'TRIGGER' from dual union all select 'TYPE' from dual union all select 'TYPE BODY' from dual union all select 'SEQUENCE' from dual union all select 'MATERIALIZED VIEW' from dual) k) loop
    add(lower(c.type), c.n);
  end loop;
  for c in (select count(*) as n from &views._tables t where &is_table) loop add('table', c.n); end loop;
  for c in (select count(*) as n from &views._synonyms s where s.owner in &own or (s.owner = 'PUBLIC' and s.table_owner in &own)) loop add('synonym', c.n); end loop;
  for c in (select count(*) as n from &views._db_links l where l.owner in &own or l.owner = 'PUBLIC') loop add('linked database', c.n); end loop;
  for c in (select (select count(*) from &views._scheduler_jobs s where s.owner in &own) + (select count(*) from &views._jobs s where s.schema_user in &own) as n from dual) loop add('scheduled job', c.n); end loop;
  for c in (select count(*) as n from &views._tab_columns c join &views._tables t on t.owner = c.owner and t.table_name = c.table_name where &is_table) loop part('column', c.n); end loop;
  for c in (select count(case when k.constraint_type in ('P', 'U', 'R') then 1 end) as n_key, count(case when k.constraint_type = 'C' then 1 end) as n_check from &views._constraints k join &views._tables t on t.owner = k.owner and t.table_name = k.table_name where &is_table) loop
    part('key', c.n_key); part('check', c.n_check);
  end loop;
  for c in (select count(*) as n from &views._indexes i join &views._tables t on t.owner = i.table_owner and t.table_name = i.table_name where &is_table and i.index_type <> 'LOB'
              and not exists (select 1 from &views._constraints k where k.owner = i.table_owner and k.table_name = i.table_name and k.index_name = i.index_name and k.constraint_type in ('P', 'U'))) loop part('index', c.n); end loop;
  dbms_output.put_line('@@ {"end":true,"counts":{' || total || '},"inside":{' || inside || '}}');
end;
/
spool off
rollback;
set termout on
prompt Written to &file.. Its last line has the number of objects of each kind.
exit
