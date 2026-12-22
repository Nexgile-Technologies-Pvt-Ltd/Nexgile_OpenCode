-- Nexgile database export for SQL Server 2012 or later, and Azure SQL. Guide: docs/cloud/database-export.md
--
-- What it does      reads the system catalogue of ONE database and writes the definitions of tables, views, procedures,
--                   functions, triggers, types, sequences and jobs to ONE text file, which you can read before you hand it on.
-- What it does not  it never reads a row of your tables, and it changes nothing: every statement is a SELECT.
-- What it needs     CONNECT and VIEW DEFINITION on the database; for the scheduled jobs also SELECT on msdb's list of jobs
--                   (the role SQLAgentReaderRole). A right that is missing is named in the file, and the rest is written.
--
--   sqlcmd -S <server> -d <database> -E -i sqlserver.sql -f 65001             (-U <login> instead of -E without Windows sign-in)
--
-- "-f 65001" keeps letters such as é. To export some schemas only, or to another file, change these two lines:
:setvar schemas ""
:setvar file "nexgile-export.txt"
-- (schemas: names with a comma between them, such as "dbo,sales"; empty is every schema)
--
-- The file: a line that starts with "@@" says what follows (JSON), a line that starts with "|" is a line of its text.

-- no headings, and no text cut at 256 characters
:setvar SQLCMDMAXVARTYPEWIDTH 0
:setvar SQLCMDERRORLEVEL 0
:on error ignore
set nocount on;
set quoted_identifier on;
set ansi_nulls on;
set concat_null_yields_null on;
set lock_timeout 10000;
set deadlock_priority low;
print 'Reading the catalogue of ' + db_name() + ' (SELECT only) ...';
go
:out $(file)
declare @probe nvarchar(1) = nchar(233);
select N'@@ {"format":"nexgile-db-export","version":1,"database":"sqlserver","server":"' + cast(serverproperty('ProductVersion') as nvarchar(100)) + N'","name":"'
  + replace(replace(db_name(), N'\', N'\\'), N'"', N'\"') + N'","time":"' + convert(nvarchar(19), sysutcdatetime(), 126) + N'Z","probe":"' + @probe + N'"}';
go
if has_perms_by_name(db_name(), 'DATABASE', 'VIEW DEFINITION') = 0
  select N'@@ {"missing":"every object","reason":"The login has no VIEW DEFINITION on the database, so SQL Server shows it only the objects it has another right on. GRANT VIEW DEFINITION TO <login>"}';
go

-- ---- tables, with their columns, keys, checks and indexes ------------------------------------------------------------
begin try
with col as (
  select c.object_id, c.column_id, c.name,
    N'  ' + quotename(c.name) + N' '
    + case when cc.definition is not null then N'as ' + cc.definition + case when cc.is_persisted = 1 then N' persisted' else N'' end
      else case when t.is_user_defined = 1 then quotename(ts.name) + N'.' + quotename(t.name) else t.name end
        + case
            when t.is_user_defined = 1 then N''
            when t.name in (N'nvarchar', N'nchar') then N'(' + case when c.max_length = -1 then N'max' else cast(c.max_length / 2 as nvarchar(10)) end + N')'
            when t.name in (N'varchar', N'char', N'varbinary', N'binary') then N'(' + case when c.max_length = -1 then N'max' else cast(c.max_length as nvarchar(10)) end + N')'
            when t.name in (N'decimal', N'numeric') then N'(' + cast(c.precision as nvarchar(10)) + N', ' + cast(c.scale as nvarchar(10)) + N')'
            when t.name in (N'datetime2', N'datetimeoffset', N'time') then N'(' + cast(c.scale as nvarchar(10)) + N')'
            else N'' end
        + case when c.is_identity = 1 then N' identity(' + cast(ic.seed_value as nvarchar(40)) + N', ' + cast(ic.increment_value as nvarchar(40)) + N')' else N'' end
        + case when d.definition is not null then N' constraint ' + quotename(d.name) + N' default ' + d.definition else N'' end
        + case when c.is_nullable = 1 then N' null' else N' not null' end
      end as line
  from sys.columns c
  join sys.types t on t.user_type_id = c.user_type_id join sys.schemas ts on ts.schema_id = t.schema_id
  left join sys.computed_columns cc on cc.object_id = c.object_id and cc.column_id = c.column_id
  left join sys.identity_columns ic on ic.object_id = c.object_id and ic.column_id = c.column_id
  left join sys.default_constraints d on d.object_id = c.default_object_id
), con as (
  select k.parent_object_id as object_id, case k.type when 'PK' then 1 else 2 end as sort, k.name,
    N'  constraint ' + quotename(k.name) + case k.type when 'PK' then N' primary key' else N' unique' end + case i.type when 1 then N' clustered' else N' nonclustered' end + N' ('
    + stuff((select N', ' + quotename(col_name(x.object_id, x.column_id)) + case when x.is_descending_key = 1 then N' desc' else N'' end
             from sys.index_columns x where x.object_id = i.object_id and x.index_id = i.index_id and x.is_included_column = 0 order by x.key_ordinal for xml path(''), type).value('.', 'nvarchar(max)'), 1, 2, N'') + N')' as line
  from sys.key_constraints k join sys.indexes i on i.object_id = k.parent_object_id and i.index_id = k.unique_index_id
  union all
  select f.parent_object_id, 3, f.name,
    N'  constraint ' + quotename(f.name) + N' foreign key ('
    + stuff((select N', ' + quotename(col_name(x.parent_object_id, x.parent_column_id)) from sys.foreign_key_columns x where x.constraint_object_id = f.object_id order by x.constraint_column_id for xml path(''), type).value('.', 'nvarchar(max)'), 1, 2, N'')
    + N') references ' + quotename(object_schema_name(f.referenced_object_id)) + N'.' + quotename(object_name(f.referenced_object_id)) + N' ('
    + stuff((select N', ' + quotename(col_name(x.referenced_object_id, x.referenced_column_id)) from sys.foreign_key_columns x where x.constraint_object_id = f.object_id order by x.constraint_column_id for xml path(''), type).value('.', 'nvarchar(max)'), 1, 2, N'')
    + N')' + case f.delete_referential_action when 1 then N' on delete cascade' when 2 then N' on delete set null' when 3 then N' on delete set default' else N'' end
    + case f.update_referential_action when 1 then N' on update cascade' when 2 then N' on update set null' when 3 then N' on update set default' else N'' end
    + case when f.is_disabled = 1 then N' /* switched off */' else N'' end
  from sys.foreign_keys f
  union all
  select k.parent_object_id, 4, k.name, N'  constraint ' + quotename(k.name) + N' check ' + k.definition + case when k.is_disabled = 1 then N' /* switched off */' else N'' end
  from sys.check_constraints k
), idx as (
  select i.object_id, i.name,
    N'create ' + case when i.is_unique = 1 then N'unique ' else N'' end + lower(i.type_desc) collate database_default + N' index ' + quotename(i.name) + N' on ' + quotename(object_schema_name(i.object_id)) + N'.' + quotename(object_name(i.object_id))
    + isnull(N' (' + stuff((select N', ' + quotename(col_name(x.object_id, x.column_id)) + case when x.is_descending_key = 1 then N' desc' else N'' end
             from sys.index_columns x where x.object_id = i.object_id and x.index_id = i.index_id and x.is_included_column = 0 and x.key_ordinal > 0 order by x.key_ordinal for xml path(''), type).value('.', 'nvarchar(max)'), 1, 2, N'') + N')', N'')
    + isnull(N' include (' + stuff((select N', ' + quotename(col_name(x.object_id, x.column_id))
             from sys.index_columns x where x.object_id = i.object_id and x.index_id = i.index_id and x.is_included_column = 1 order by x.index_column_id for xml path(''), type).value('.', 'nvarchar(max)'), 1, 2, N'') + N')', N'')
    + isnull(N' where ' + i.filter_definition, N'') + N';' as line
  from sys.indexes i where i.type > 0 and i.is_primary_key = 0 and i.is_unique_constraint = 0 and i.is_hypothetical = 0
)
select N'@@ {"kind":"table","schema":"' + j.s + N'","name":"' + j.n + N'"}' + nchar(10) + N'|' + replace(replace(b.body, nchar(13) + nchar(10), nchar(10)), nchar(10), nchar(10) + N'|')
from sys.tables o join sys.schemas s on s.schema_id = o.schema_id
cross apply (select replace(replace(replace(replace(replace(s.name, N'\', N'\\'), N'"', N'\"'), nchar(10), N'\n'), nchar(13), N'\r'), nchar(9), N'\t') as s,
                    replace(replace(replace(replace(replace(o.name, N'\', N'\\'), N'"', N'\"'), nchar(10), N'\n'), nchar(13), N'\r'), nchar(9), N'\t') as n) j
cross apply (select N'create table ' + quotename(s.name) + N'.' + quotename(o.name) + N' (' + nchar(10)
  + stuff((select N',' + nchar(10) + l.line from (select 0 as sort, column_id as at, N'' as name, line from col where col.object_id = o.object_id
                                                  union all select sort, 0, name, line from con where con.object_id = o.object_id) l
           order by l.sort, l.at, l.name for xml path(''), type).value('.', 'nvarchar(max)'), 1, 2, N'') + nchar(10) + N');'
  + isnull((select nchar(10) + idx.line from idx where idx.object_id = o.object_id order by idx.name for xml path(''), type).value('.', 'nvarchar(max)'), N'')
  + isnull((select nchar(10) + N'-- ' + case when e.minor_id = 0 then N'the table' else quotename(col_name(e.major_id, e.minor_id)) end + N': ' + replace(replace(cast(e.value as nvarchar(max)), nchar(13), N''), nchar(10), N' ')
            from sys.extended_properties e where e.class = 1 and e.major_id = o.object_id and e.name = N'MS_Description' order by e.minor_id for xml path(''), type).value('.', 'nvarchar(max)'), N'') as body) b
where o.is_ms_shipped = 0 and (N'$(schemas)' = N'' or charindex(N',' + s.name + N',', N',$(schemas),') > 0)
order by s.name collate Latin1_General_BIN2, o.name collate Latin1_General_BIN2;
end try begin catch
  select N'@@ {"missing":"table","reason":"' + replace(replace(replace(error_message(), N'\', N'\\'), N'"', N'\"'), nchar(10), N' ') + N'"}';
end catch;
go

-- ---- views, procedures, functions and triggers: their own text ----------------------------------------------------------
begin try
select N'@@ {"kind":"' + k.kind + N'","schema":"' + j.s + N'","name":"' + j.n + N'"' + case when p.name is null then N'' else N',"on":"' + j.p + N'"' end
  + case when m.definition is not null then N',"lines":' + cast(1 + len(t.body + N'.') - len(replace(t.body, nchar(10), N'') + N'.') as nvarchar(20)) + N'}' + nchar(10) + N'|' + replace(t.body, nchar(10), nchar(10) + N'|')
      + case when g.is_disabled = 1 then nchar(10) + N'|-- the trigger is switched off' else N'' end
    when o.type in ('PC', 'FS', 'FT', 'AF', 'TA') then N',"unreadable":"program of an assembly"}'
    when objectproperty(o.object_id, 'IsEncrypted') = 1 then N',"unreadable":"encrypted"}'
    else N',"unreadable":"no right to see it: VIEW DEFINITION"}' end
from sys.objects o join sys.schemas s on s.schema_id = o.schema_id
left join sys.sql_modules m on m.object_id = o.object_id left join sys.triggers g on g.object_id = o.object_id left join sys.objects p on p.object_id = o.parent_object_id
cross apply (select case when o.type = 'V' then N'view' when o.type in ('P', 'PC') then N'procedure' when o.type in ('TR', 'TA') then N'trigger' when o.type = 'AF' then N'aggregate' else N'function' end as kind) k
cross apply (select replace(m.definition, nchar(13) + nchar(10), nchar(10)) as body) t
cross apply (select replace(replace(replace(replace(replace(s.name, N'\', N'\\'), N'"', N'\"'), nchar(10), N'\n'), nchar(13), N'\r'), nchar(9), N'\t') as s,
                    replace(replace(replace(replace(replace(o.name, N'\', N'\\'), N'"', N'\"'), nchar(10), N'\n'), nchar(13), N'\r'), nchar(9), N'\t') as n,
                    replace(replace(replace(replace(replace(p.name, N'\', N'\\'), N'"', N'\"'), nchar(10), N'\n'), nchar(13), N'\r'), nchar(9), N'\t') as p) j
where o.type in ('V', 'P', 'PC', 'FN', 'IF', 'TF', 'FS', 'FT', 'AF', 'TR', 'TA') and o.is_ms_shipped = 0 and (N'$(schemas)' = N'' or charindex(N',' + s.name + N',', N',$(schemas),') > 0)
order by k.kind, s.name collate Latin1_General_BIN2, o.name collate Latin1_General_BIN2;
end try begin catch
  select N'@@ {"missing":"view, procedure, function and trigger","reason":"' + replace(replace(replace(error_message(), N'\', N'\\'), N'"', N'\"'), nchar(10), N' ') + N'"}';
end catch;
go
-- triggers of the whole database (on CREATE, ALTER and so on)
begin try
select N'@@ {"kind":"database trigger","schema":null,"name":"' + replace(replace(g.name, N'\', N'\\'), N'"', N'\"') + N'"'
  + case when m.definition is not null then N'}' + nchar(10) + N'|' + replace(replace(m.definition, nchar(13) + nchar(10), nchar(10)), nchar(10), nchar(10) + N'|') + case when g.is_disabled = 1 then nchar(10) + N'|-- the trigger is switched off' else N'' end
    else N',"unreadable":"encrypted, or no right to see it: VIEW DEFINITION"}' end
from sys.triggers g left join sys.sql_modules m on m.object_id = g.object_id where g.parent_class = 0 and g.is_ms_shipped = 0
order by g.name collate Latin1_General_BIN2;
end try begin catch
  select N'@@ {"missing":"database trigger","reason":"' + replace(replace(replace(error_message(), N'\', N'\\'), N'"', N'\"'), nchar(10), N' ') + N'"}';
end catch;
go

-- ---- sequences, synonyms and types ----------------------------------------------------------------------------------------
begin try
select N'@@ {"kind":"sequence","schema":"' + replace(replace(s.name, N'\', N'\\'), N'"', N'\"') + N'","name":"' + replace(replace(q.name, N'\', N'\\'), N'"', N'\"') + N'"}' + nchar(10)
  + N'|create sequence ' + quotename(s.name) + N'.' + quotename(q.name) + N' as ' + type_name(q.user_type_id) + N' start with ' + cast(q.start_value as nvarchar(40)) + N' increment by ' + cast(q.increment as nvarchar(40))
  + N' minvalue ' + cast(q.minimum_value as nvarchar(40)) + N' maxvalue ' + cast(q.maximum_value as nvarchar(40)) + case when q.is_cycling = 1 then N' cycle' else N' no cycle' end + N';'
from sys.sequences q join sys.schemas s on s.schema_id = q.schema_id where N'$(schemas)' = N'' or charindex(N',' + s.name + N',', N',$(schemas),') > 0
order by s.name collate Latin1_General_BIN2, q.name collate Latin1_General_BIN2;
select N'@@ {"kind":"synonym","schema":"' + replace(replace(s.name, N'\', N'\\'), N'"', N'\"') + N'","name":"' + replace(replace(y.name, N'\', N'\\'), N'"', N'\"') + N'"}' + nchar(10)
  + N'|create synonym ' + quotename(s.name) + N'.' + quotename(y.name) + N' for ' + y.base_object_name + N';'
from sys.synonyms y join sys.schemas s on s.schema_id = y.schema_id where N'$(schemas)' = N'' or charindex(N',' + s.name + N',', N',$(schemas),') > 0
order by s.name collate Latin1_General_BIN2, y.name collate Latin1_General_BIN2;
select N'@@ {"kind":"type","schema":"' + replace(replace(s.name, N'\', N'\\'), N'"', N'\"') + N'","name":"' + replace(replace(t.name, N'\', N'\\'), N'"', N'\"') + N'"}' + nchar(10)
  + N'|create type ' + quotename(s.name) + N'.' + quotename(t.name)
  + case when tt.type_table_object_id is not null then N' as table (' + nchar(10) + N'|'
      + stuff((select N',' + nchar(10) + N'|  ' + quotename(c.name) + N' ' + type_name(c.user_type_id)
                 + case when type_name(c.user_type_id) in (N'nvarchar', N'nchar') then N'(' + case when c.max_length = -1 then N'max' else cast(c.max_length / 2 as nvarchar(10)) end + N')'
                        when type_name(c.user_type_id) in (N'varchar', N'char', N'varbinary', N'binary') then N'(' + case when c.max_length = -1 then N'max' else cast(c.max_length as nvarchar(10)) end + N')'
                        when type_name(c.user_type_id) in (N'decimal', N'numeric') then N'(' + cast(c.precision as nvarchar(10)) + N', ' + cast(c.scale as nvarchar(10)) + N')' else N'' end
                 + case when c.is_nullable = 1 then N' null' else N' not null' end
               from sys.columns c where c.object_id = tt.type_table_object_id order by c.column_id for xml path(''), type).value('.', 'nvarchar(max)'), 1, 3, N'') + nchar(10) + N'|);'
    when t.is_assembly_type = 1 then N' external name /* an assembly */;'
    else N' from ' + type_name(t.system_type_id)
      + case when type_name(t.system_type_id) in (N'nvarchar', N'nchar') then N'(' + case when t.max_length = -1 then N'max' else cast(t.max_length / 2 as nvarchar(10)) end + N')'
             when type_name(t.system_type_id) in (N'varchar', N'char', N'varbinary', N'binary') then N'(' + case when t.max_length = -1 then N'max' else cast(t.max_length as nvarchar(10)) end + N')'
             when type_name(t.system_type_id) in (N'decimal', N'numeric') then N'(' + cast(t.precision as nvarchar(10)) + N', ' + cast(t.scale as nvarchar(10)) + N')' else N'' end
      + case when t.is_nullable = 1 then N' null' else N' not null' end + N';' end
from sys.types t join sys.schemas s on s.schema_id = t.schema_id left join sys.table_types tt on tt.user_type_id = t.user_type_id
where t.is_user_defined = 1 and (N'$(schemas)' = N'' or charindex(N',' + s.name + N',', N',$(schemas),') > 0)
order by s.name collate Latin1_General_BIN2, t.name collate Latin1_General_BIN2;
end try begin catch
  select N'@@ {"missing":"sequence, synonym and type","reason":"' + replace(replace(replace(error_message(), N'\', N'\\'), N'"', N'\"'), nchar(10), N' ') + N'"}';
end catch;
go

-- ---- the names of linked databases (no address, no login, no password) ------------------------------------------------------
begin try
select N'@@ {"kind":"linked database","schema":null,"name":"' + replace(replace(v.name, N'\', N'\\'), N'"', N'\"') + N'"}' + nchar(10)
  + N'|-- a linked server (' + isnull(nullif(v.product, N''), v.provider) + N'); its address and logins are left out' + nchar(10) + N'|-- ' + quotename(v.name)
from sys.servers v where v.is_linked = 1 order by v.name collate Latin1_General_BIN2;
end try begin catch
  select N'@@ {"missing":"linked database","reason":"' + replace(replace(replace(error_message(), N'\', N'\\'), N'"', N'\"'), nchar(10), N' ') + N'"}';
end catch;
go

-- ---- scheduled jobs that have a step in this database: SQL Server Agent keeps their list in msdb -------------------------------
begin try
exec (N'select N''@@ {"kind":"scheduled job","schema":null,"name":"'' + replace(replace(j.name, N''\'', N''\\''), N''"'', N''\"'') + N''"}'' + nchar(10) + N''|-- '' + case when j.enabled = 1 then N''switched on'' else N''switched off'' end
  + isnull((select nchar(10) + N''|-- step '' + cast(t.step_id as nvarchar(10)) + N'': '' + replace(replace(t.step_name, nchar(13), N''''), nchar(10), N'' '') + N'' ('' + t.subsystem + N'')'' + nchar(10) + N''|''
            + replace(replace(isnull(t.command, N''''), nchar(13) + nchar(10), nchar(10)), nchar(10), nchar(10) + N''|'')
          from msdb.dbo.sysjobsteps t where t.job_id = j.job_id order by t.step_id for xml path(''''), type).value(''.'', ''nvarchar(max)''), N'''')
from msdb.dbo.sysjobs j where exists (select 1 from msdb.dbo.sysjobsteps t where t.job_id = j.job_id and t.database_name = db_name())
order by j.name collate Latin1_General_BIN2;');
end try begin catch
  select N'@@ {"missing":"scheduled job","reason":"' + replace(replace(replace(error_message(), N'\', N'\\'), N'"', N'\"'), nchar(10), N' ') + N'"}';
end catch;
go

-- ---- the end: how many of each the catalogue has -----------------------------------------------------------------------------
declare @jobs nvarchar(20) = N'null', @counts nvarchar(max), @inside nvarchar(max);
begin try
  exec sp_executesql N'select @n = cast(count(*) as nvarchar(20)) from msdb.dbo.sysjobs j where exists (select 1 from msdb.dbo.sysjobsteps t where t.job_id = j.job_id and t.database_name = db_name())', N'@n nvarchar(20) output', @jobs output;
end try begin catch set @jobs = N'null'; end catch;
with own as (select o.object_id, o.type from sys.objects o join sys.schemas s on s.schema_id = o.schema_id where o.is_ms_shipped = 0 and (N'$(schemas)' = N'' or charindex(N',' + s.name + N',', N',$(schemas),') > 0))
select @counts = N'{"table":' + cast((select count(*) from own where type = 'U') as nvarchar(20))
  + N',"view":' + cast((select count(*) from own where type = 'V') as nvarchar(20)) + N',"procedure":' + cast((select count(*) from own where type in ('P', 'PC')) as nvarchar(20))
  + N',"function":' + cast((select count(*) from own where type in ('FN', 'IF', 'TF', 'FS', 'FT')) as nvarchar(20)) + N',"aggregate":' + cast((select count(*) from own where type = 'AF') as nvarchar(20))
  + N',"trigger":' + cast((select count(*) from own where type in ('TR', 'TA')) as nvarchar(20)) + N',"database trigger":' + cast((select count(*) from sys.triggers where parent_class = 0 and is_ms_shipped = 0) as nvarchar(20))
  + N',"sequence":' + cast((select count(*) from own where type = 'SO') as nvarchar(20)) + N',"synonym":' + cast((select count(*) from own where type = 'SN') as nvarchar(20))
  + N',"type":' + cast((select count(*) from sys.types t join sys.schemas s on s.schema_id = t.schema_id where t.is_user_defined = 1 and (N'$(schemas)' = N'' or charindex(N',' + s.name + N',', N',$(schemas),') > 0)) as nvarchar(20))
  + N',"linked database":' + cast((select count(*) from sys.servers where is_linked = 1) as nvarchar(20)) + N',"scheduled job":' + @jobs + N'}',
  @inside = N'{"column":' + cast((select count(*) from sys.columns c join own on own.object_id = c.object_id where own.type = 'U') as nvarchar(20))
  + N',"key":' + cast((select count(*) from sys.key_constraints c join own on own.object_id = c.parent_object_id where own.type = 'U') + (select count(*) from sys.foreign_keys c join own on own.object_id = c.parent_object_id where own.type = 'U') as nvarchar(20))
  + N',"check":' + cast((select count(*) from sys.check_constraints c join own on own.object_id = c.parent_object_id where own.type = 'U') as nvarchar(20))
  + N',"index":' + cast((select count(*) from sys.indexes i join own on own.object_id = i.object_id where own.type = 'U' and i.type > 0 and i.is_primary_key = 0 and i.is_unique_constraint = 0 and i.is_hypothetical = 0) as nvarchar(20)) + N'}';
select N'@@ {"end":true,"counts":' + @counts + N',"inside":' + @inside + N'}';
go
:out stdout
print 'Written to $(file). Its last line has the number of objects of each kind.';
go
