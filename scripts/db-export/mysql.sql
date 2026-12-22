-- Nexgile database export for MySQL 5.7 or later. Guide: docs/cloud/database-export.md
--
-- What it does      reads the catalogue (information_schema) of ONE database and prints the definitions of tables, views,
--                   procedures, functions, triggers and events as text, which you can read before you hand it on.
-- What it does not  it never reads a row of your tables, and it changes nothing: it is one read-only transaction.
-- What it needs     rights to see the definitions, none of which lets the login read a row:
--                     GRANT REFERENCES, SHOW VIEW, TRIGGER, EVENT ON shop.* TO reader;
--                     GRANT SHOW_ROUTINE ON *.* TO reader;       (from 8.0.20; before that only the owner's text is shown)
--                   A right that is missing is named in the output, and the rest is written.
--
--   mysql --batch --raw --skip-column-names --default-character-set=utf8mb4 -h <host> -u <user> -p <database> < mysql.sql > nexgile-export.txt
--
-- On Windows, run it in the Command Prompt. PowerShell does not know "<".
-- The output: a line that starts with "@@" says what follows (JSON), a line that starts with "|" is a line of its text.

set session sql_mode = '';
set session group_concat_max_len = 1073741824;
set session transaction isolation level repeatable read;
start transaction read only;
set @db = database(), @maria = version() like '%MariaDB%';

select concat('@@ ', json_object('format', 'nexgile-db-export', 'version', 1, 'database', if(@maria, 'mariadb', 'mysql'), 'server', version(), 'name', @db,
  'time', date_format(utc_timestamp(), '%Y-%m-%dT%H:%i:%sZ')));

-- the number of objects that this login can see; a kind with none may also be one it has no right to
select count(*) into @tables from information_schema.tables where table_schema = @db and table_type not in ('VIEW', 'SEQUENCE', 'SYSTEM VIEW');
select count(*) into @views from information_schema.views where table_schema = @db;
select count(*) into @procedures from information_schema.routines where routine_schema = @db and routine_type = 'PROCEDURE';
select count(*) into @functions from information_schema.routines where routine_schema = @db and routine_type = 'FUNCTION';
select count(*) into @triggers from information_schema.triggers where trigger_schema = @db;
select count(*) into @events from information_schema.events where event_schema = @db;
select count(*) into @columns from information_schema.columns c join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name
where c.table_schema = @db and t.table_type not in ('VIEW', 'SEQUENCE', 'SYSTEM VIEW');
select count(*) into @keys from information_schema.table_constraints where table_schema = @db and constraint_type in ('PRIMARY KEY', 'UNIQUE', 'FOREIGN KEY');
select count(*) into @checks from information_schema.table_constraints where table_schema = @db and constraint_type = 'CHECK';
select count(distinct s.table_name, s.index_name) into @indexes from information_schema.statistics s where s.table_schema = @db
  and not exists (select 1 from information_schema.table_constraints k where k.table_schema = s.table_schema and k.table_name = s.table_name and k.constraint_name = s.index_name and k.constraint_type in ('PRIMARY KEY', 'UNIQUE'));

select concat('@@ ', json_object('missing', 'table and view', 'reason', 'None is visible. Either the database has none, or the login has no right on them: GRANT REFERENCES, SHOW VIEW ON <database>.* TO <login>')) as line from dual where @tables + @views = 0
union all select concat('@@ ', json_object('missing', 'procedure and function', 'reason', 'None is visible. Either the database has none, or the login has no right to see them: GRANT SHOW_ROUTINE ON *.* TO <login>')) from dual where @procedures + @functions = 0
union all select concat('@@ ', json_object('missing', 'trigger', 'reason', 'None is visible. Either the database has none, or the login has no right to see them: GRANT TRIGGER ON <database>.* TO <login>')) from dual where @triggers = 0
union all select concat('@@ ', json_object('missing', 'scheduled job', 'reason', 'None is visible. Either the database has none, or the login has no right to see them: GRANT EVENT ON <database>.* TO <login>')) from dual where @events = 0;

-- ---- tables, with their columns, keys, checks and indexes ------------------------------------------------------------

-- MySQL 5.7 has no checks and no table that lists them, so that part of the statement is put in where it can run
set @check_lines = if((select count(*) from information_schema.tables where table_schema = 'information_schema' and table_name = 'CHECK_CONSTRAINTS') = 0, "null",
  concat("(select group_concat('  constraint `', replace(k.constraint_name, '`', '``'), '` check ', if(left(x.check_clause, 1) = '(', '', '('), replace(x.check_clause, '\\\\''', ''''), if(left(x.check_clause, 1) = '(', '', ')') order by k.constraint_name separator ',\\n')
     from information_schema.table_constraints k join information_schema.check_constraints x on x.constraint_schema = k.constraint_schema and x.constraint_name = k.constraint_name", if(@maria, " and x.table_name = k.table_name", ""), "
     where k.table_schema = t.table_schema and k.table_name = t.table_name and k.constraint_type = 'CHECK')"));
set @statement = concat("
select concat('@@ ', json_object('kind', 'table', 'schema', t.table_schema, 'name', t.table_name), '\\n|', replace(replace(concat(
  'create table `', replace(t.table_name, '`', '``'), '` (\\n', concat_ws(',\\n',
    (select group_concat('  `', replace(c.column_name, '`', '``'), '` ', c.column_type,
        if(c.collation_name <> t.table_collation, concat(' collate ', c.collation_name), ''),
        if(coalesce(c.generation_expression, '') <> '', concat(' generated always as (', replace(c.generation_expression, '\\\\''', ''''), ')', if(c.extra like '%STORED%' or c.extra like '%PERSISTENT%', ' stored', ' virtual')), ''),
        if(c.is_nullable = 'YES', '', ' not null'),
        case when coalesce(c.generation_expression, '') <> '' or c.column_default is null then ''
             when @maria or c.column_default like 'CURRENT_TIMESTAMP%' then concat(' default ', c.column_default)
             when c.extra like '%DEFAULT_GENERATED%' then concat(' default (', replace(c.column_default, '\\\\''', ''''), ')')
             else concat(' default ', quote(c.column_default)) end,
        if(c.extra like '%auto_increment%', ' auto_increment', ''), if(c.extra like '%on update%', concat(' ', substring(c.extra, locate('on update', lower(c.extra)))), ''),
        if(c.column_comment <> '', concat(' comment ', quote(c.column_comment)), '') order by c.ordinal_position separator ',\\n')
     from information_schema.columns c where c.table_schema = t.table_schema and c.table_name = t.table_name),
    (select group_concat(i.line order by i.sort, i.name separator ',\\n') from (
        select s.table_name, s.index_name as name, if(s.index_name = 'PRIMARY', 0, if(s.non_unique = 0, 1, 3)) as sort,
          concat('  ', if(s.index_name = 'PRIMARY', 'primary key', concat(if(s.non_unique = 0, 'unique ', if(s.index_type in ('FULLTEXT', 'SPATIAL'), concat(lower(s.index_type), ' '), '')), 'key `', replace(s.index_name, '`', '``'), '`')), ' (',
            group_concat(", if((select count(*) from information_schema.columns where table_schema = 'information_schema' and table_name = 'STATISTICS' and column_name = 'EXPRESSION') = 0, "", "if(s.expression is not null, concat('(', replace(s.expression, '\\\\''', ''''), ')'), "),
              "concat('`', replace(s.column_name, '`', '``'), '`', if(s.sub_part is null, '', concat('(', s.sub_part, ')')))", if((select count(*) from information_schema.columns where table_schema = 'information_schema' and table_name = 'STATISTICS' and column_name = 'EXPRESSION') = 0, "", ")"), ",
              if(s.collation = 'D', ' desc', '') order by s.seq_in_index separator ', '), ')') as line
        from information_schema.statistics s where s.table_schema = @db group by s.table_name, s.index_name, s.non_unique, s.index_type) i where i.table_name = t.table_name),
    (select group_concat(f.line order by f.name separator ',\\n') from (
        select u.table_name, u.constraint_name as name, concat('  constraint `', replace(u.constraint_name, '`', '``'), '` foreign key (', group_concat('`', replace(u.column_name, '`', '``'), '`' order by u.ordinal_position separator ', '), ') references ',
            if(max(u.referenced_table_schema) = @db, '', concat('`', replace(max(u.referenced_table_schema), '`', '``'), '`.')), '`', replace(max(u.referenced_table_name), '`', '``'), '` (', group_concat('`', replace(u.referenced_column_name, '`', '``'), '`' order by u.ordinal_position separator ', '), ')',
            ' on delete ', lower(max(r.delete_rule)), ' on update ', lower(max(r.update_rule))) as line
        from information_schema.key_column_usage u join information_schema.referential_constraints r on r.constraint_schema = u.constraint_schema and r.constraint_name = u.constraint_name and r.table_name = u.table_name
        where u.table_schema = @db and u.referenced_table_name is not null group by u.table_name, u.constraint_name) f where f.table_name = t.table_name),
    ", @check_lines, "),
  '\\n) engine = ', coalesce(t.engine, 'unknown'), coalesce(concat(' collate = ', t.table_collation), ''), if(t.table_comment <> '', concat(' comment = ', quote(t.table_comment)), ''),
  coalesce((select concat('\\npartition by ', lower(max(p.partition_method)), ' (', max(p.partition_expression), ')') from information_schema.partitions p where p.table_schema = t.table_schema and p.table_name = t.table_name and p.partition_method is not null), ''),
  ';'), '\\r\\n', '\\n'), '\\n', '\\n|')) as line
from information_schema.tables t
where t.table_schema = @db and t.table_type not in ('VIEW', 'SEQUENCE', 'SYSTEM VIEW')
order by t.table_name");
prepare s from @statement;
execute s;
deallocate prepare s;

-- ---- views -----------------------------------------------------------------------------------------------------------

select concat('@@ ', if(v.view_definition = '', json_object('kind', 'view', 'schema', v.table_schema, 'name', v.table_name, 'unreadable', 'no right to see it: MySQL asks for SHOW VIEW and SELECT on the view'),
  json_object('kind', 'view', 'schema', v.table_schema, 'name', v.table_name)),
  if(v.view_definition = '', '', concat('\n|', replace(replace(concat('create or replace sql security ', lower(v.security_type), ' view `', replace(v.table_name, '`', '``'), '` as\n', v.view_definition,
    if(v.check_option = 'NONE', '', concat('\nwith ', lower(v.check_option), ' check option')), ';'), '\r\n', '\n'), '\n', '\n|')))) as line
from information_schema.views v where v.table_schema = @db order by v.table_name;

-- ---- procedures and functions -----------------------------------------------------------------------------------------

select concat('@@ ', if(r.routine_definition is null, json_object('kind', lower(r.routine_type), 'schema', r.routine_schema, 'name', r.routine_name, 'unreadable', 'no right to see it: SHOW_ROUTINE'),
  json_object('kind', lower(r.routine_type), 'schema', r.routine_schema, 'name', r.routine_name)),
  if(r.routine_definition is null, '', concat('\n|', replace(replace(concat('create ', lower(r.routine_type), ' `', replace(r.routine_name, '`', '``'), '` (',
    coalesce((select group_concat(if(r.routine_type = 'PROCEDURE', concat(lower(p.parameter_mode), ' '), ''), '`', replace(p.parameter_name, '`', '``'), '` ', p.dtd_identifier order by p.ordinal_position separator ', ')
              from information_schema.parameters p where p.specific_schema = r.routine_schema and p.specific_name = r.specific_name and p.routine_type = r.routine_type and p.ordinal_position > 0), ''), ')',
    if(r.routine_type = 'FUNCTION', concat(' returns ', r.dtd_identifier), ''), '\n', if(r.is_deterministic = 'YES', 'deterministic ', ''), lower(r.sql_data_access), ' sql security ', lower(r.security_type),
    if(r.routine_comment <> '', concat(' comment ', quote(r.routine_comment)), ''), '\n', r.routine_definition, ';'), '\r\n', '\n'), '\n', '\n|')))) as line
from information_schema.routines r where r.routine_schema = @db order by r.routine_type, r.routine_name;

-- ---- triggers ---------------------------------------------------------------------------------------------------------

select concat('@@ ', json_object('kind', 'trigger', 'schema', g.trigger_schema, 'name', g.trigger_name, 'on', g.event_object_table), '\n|',
  replace(replace(concat('create trigger `', replace(g.trigger_name, '`', '``'), '` ', lower(g.action_timing), ' ', lower(g.event_manipulation), ' on `', replace(g.event_object_table, '`', '``'), '` for each row\n', g.action_statement, ';'), '\r\n', '\n'), '\n', '\n|')) as line
from information_schema.triggers g where g.trigger_schema = @db order by g.trigger_name;

-- ---- scheduled jobs: MySQL calls them events ------------------------------------------------------------------------------

select concat('@@ ', json_object('kind', 'scheduled job', 'schema', e.event_schema, 'name', e.event_name), '\n|',
  replace(replace(concat('create event `', replace(e.event_name, '`', '``'), '` on schedule ', if(e.event_type = 'RECURRING', concat('every ', quote(e.interval_value), ' ', lower(e.interval_field)), concat('at ', quote(e.execute_at))),
    if(e.status = 'ENABLED', '', ' disable'), if(e.event_comment <> '', concat(' comment ', quote(e.event_comment)), ''), ' do\n', e.event_definition, ';'), '\r\n', '\n'), '\n', '\n|')) as line
from information_schema.events e where e.event_schema = @db order by e.event_name;

-- ---- the names of linked databases (no address, no user, no password) -------------------------------------------------------

set @me = concat('''', replace(current_user(), '@', '''@'''), ''''), @links = null;
set @may = (select count(*) from information_schema.user_privileges where privilege_type = 'SELECT' and grantee = @me)
  + (select count(*) from information_schema.schema_privileges where privilege_type = 'SELECT' and grantee = @me and table_schema = 'mysql')
  + (select count(*) from information_schema.table_privileges where privilege_type = 'SELECT' and grantee = @me and table_schema = 'mysql' and table_name = 'servers');
set @statement = if(@may > 0, "select concat('@@ ', json_object('kind', 'linked database', 'schema', null, 'name', server_name), '\\n|-- a linked server (', wrapper, '); its address and logins are left out') as line from mysql.servers order by server_name",
  "select concat('@@ ', json_object('missing', 'linked database', 'reason', 'The login may not read their list: GRANT SELECT ON mysql.servers TO <login>')) as line");
prepare s from @statement;
execute s;
deallocate prepare s;
set @statement = if(@may > 0, "select count(*) into @links from mysql.servers", "set @links = null");
prepare s from @statement;
execute s;
deallocate prepare s;

-- ---- the end: how many of each the catalogue has ------------------------------------------------------------------------------

select concat('@@ ', json_object('end', true, 'counts', json_object('table', @tables, 'view', @views, 'procedure', @procedures, 'function', @functions, 'trigger', @triggers, 'scheduled job', @events, 'linked database', @links),
  'inside', json_object('column', @columns, 'key', @keys, 'check', @checks, 'index', @indexes))) as line;
rollback;
