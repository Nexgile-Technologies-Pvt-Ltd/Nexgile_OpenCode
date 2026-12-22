-- Nexgile database export for Db2 for Linux, UNIX and Windows, 10.5 or later. Guide: docs/cloud/database-export.md
--
-- What it does      reads the catalogue (the SYSCAT views) of ONE database and prints the definitions of tables, views, procedures,
--                   functions, modules, triggers, types and sequences as text, which you can read before you hand it on.
-- What it does not  it never reads a row of your tables, and it changes nothing: there is no statement here that could.
-- What it needs     CONNECT, SELECT on the SYSCAT views and EXECUTE on the module SYSIBMADM.DBMS_OUTPUT. Every login has the last two
--                   unless the database was made RESTRICTIVE. A right that is missing is named by Db2 in the output, and the rest is written.
--
--   db2 connect to <database> user <user>
--   db2 +c -tf db2.sql > nexgile-export.txt
--
-- On Windows, run it in the Db2 command window (db2cmd). To export some schemas only, add their names here, such as "system path, SALES, HR"
-- (this is a setting of this connection; it changes nothing in the database):
set current path = system path;
--
-- The output: "@@" says what follows (JSON), "|" is a line of its text, "+" goes on with the line before; other lines are Db2's own messages.

set current isolation = ur;
set serveroutput on;
--#SET TERMINATOR @
begin
  declare release varchar(200);
  set release = (select service_level from table(sysproc.env_get_inst_info()));
  call dbms_output.put_line('@@ {"format":"nexgile-db-export","version":1,"database":"db2","server":"' || replace(release, '"', '') || '","name":"' || rtrim(current server)
    || '","time":"' || varchar_format(current timestamp - current timezone, 'YYYY-MM-DD') || 'T' || varchar_format(current timestamp - current timezone, 'HH24:MI:SS') || 'Z"}');
end@

-- ---- tables, with their columns, keys, checks and indexes ------------------------------------------------------------------

begin
  declare body clob(2m);
  declare cut integer;
  for o as
    select 'table' as kind, replace(replace(rtrim(t.tabschema), '\', '\\'), '"', '\"') as schema_, replace(replace(rtrim(t.tabname), '\', '\\'), '"', '\"') as name_, varchar('', 1) as more,
      clob('create table ' || '"' || replace(rtrim(t.tabschema), '"', '""') || '"' || '.' || '"' || replace(rtrim(t.tabname), '"', '""') || '"' || ' (' || chr(10), 2000000)
      || (select listagg(clob('  ' || '"' || replace(rtrim(c.colname), '"', '""') || '"' || ' ' || case when c.typeschema not like 'SYS%' then '"' || replace(rtrim(c.typeschema), '"', '""') || '"' || '.' || '"' || replace(rtrim(c.typename), '"', '""') || '"' else lower(c.typename)
        || case when c.typename in ('VARCHAR', 'CHARACTER', 'CLOB', 'BLOB', 'DBCLOB', 'GRAPHIC', 'VARGRAPHIC', 'BINARY', 'VARBINARY', 'TIMESTAMP') then '(' || case when c.typename = 'TIMESTAMP' then c.scale else c.length end || ')'
                when c.typename = 'DECIMAL' then '(' || c.length || ', ' || c.scale || ')' when c.typename = 'DECFLOAT' then case when c.length = 8 then '(16)' else '(34)' end else '' end
        end
          || case when c.nulls = 'N' then ' not null' else '' end
          || case when c.identity = 'Y' then ' generated ' || case when c.generated = 'A' then 'always' else 'by default' end || ' as identity'
                  when c.generated <> '' and c.text is not null then ' generated always ' || varchar(c.text, 8000)
                  when c.default is not null then ' default ' || c.default else '' end, 2000000), ',' || chr(10)) within group (order by c.colno)
          from syscat.columns c where c.tabschema = t.tabschema and c.tabname = t.tabname)
      || coalesce((select ',' || chr(10) || listagg('  constraint ' || '"' || replace(rtrim(k.constname), '"', '""') || '"' || case k.type when 'P' then ' primary key (' else ' unique (' end
            || (select listagg('"' || replace(rtrim(u.colname), '"', '""') || '"', ', ') within group (order by u.colseq) from syscat.keycoluse u where u.constname = k.constname and u.tabschema = k.tabschema and u.tabname = k.tabname) || ')', ',' || chr(10)) within group (order by k.type, k.constname)
          from syscat.tabconst k where k.tabschema = t.tabschema and k.tabname = t.tabname and k.type in ('P', 'U')), '')
      || coalesce((select ',' || chr(10) || listagg('  constraint ' || '"' || replace(rtrim(r.constname), '"', '""') || '"' || ' foreign key ('
            || (select listagg('"' || replace(rtrim(u.colname), '"', '""') || '"', ', ') within group (order by u.colseq) from syscat.keycoluse u where u.constname = r.constname and u.tabschema = r.tabschema and u.tabname = r.tabname)
            || ') references ' || '"' || replace(rtrim(r.reftabschema), '"', '""') || '"' || '.' || '"' || replace(rtrim(r.reftabname), '"', '""') || '"' || ' ('
            || (select listagg('"' || replace(rtrim(u.colname), '"', '""') || '"', ', ') within group (order by u.colseq) from syscat.keycoluse u where u.constname = r.refkeyname and u.tabschema = r.reftabschema and u.tabname = r.reftabname) || ')'
            || case r.deleterule when 'C' then ' on delete cascade' when 'N' then ' on delete set null' when 'R' then ' on delete restrict' else '' end, ',' || chr(10)) within group (order by r.constname)
          from syscat.references r where r.tabschema = t.tabschema and r.tabname = t.tabname), '')
      || coalesce((select ',' || chr(10) || listagg('  constraint ' || '"' || replace(rtrim(k.constname), '"', '""') || '"' || ' check (' || varchar(k.text, 8000) || ')', ',' || chr(10)) within group (order by k.constname)
          from syscat.checks k where k.tabschema = t.tabschema and k.tabname = t.tabname and k.type = 'C'), '')
      || chr(10) || ')'
      || coalesce((select chr(10) || 'partition by range (' || listagg(varchar(p.datapartitionexpression, 1000), ', ') within group (order by p.datapartitionkeyseq) || ') /* the bounds are left out */'
          from syscat.datapartitionexpression p where p.tabschema = t.tabschema and p.tabname = t.tabname having count(*) > 0), '') || ';'
      || coalesce((select listagg(chr(10) || 'create ' || case when i.uniquerule = 'U' then 'unique ' else '' end || 'index ' || '"' || replace(rtrim(i.indschema), '"', '""') || '"' || '.' || '"' || replace(rtrim(i.indname), '"', '""') || '"' || ' on ' || '"' || replace(rtrim(t.tabschema), '"', '""') || '"' || '.' || '"' || replace(rtrim(t.tabname), '"', '""') || '"' || ' ('
            || (select listagg(coalesce(varchar(u.text, 2000), '"' || replace(rtrim(u.colname), '"', '""') || '"') || case when u.colorder = 'D' then ' desc' else '' end, ', ') within group (order by u.colseq) from syscat.indexcoluse u where u.indschema = i.indschema and u.indname = i.indname and u.colorder <> 'I') || ')'
            || coalesce((select ' include (' || listagg('"' || replace(rtrim(u.colname), '"', '""') || '"', ', ') within group (order by u.colseq) || ')' from syscat.indexcoluse u where u.indschema = i.indschema and u.indname = i.indname and u.colorder = 'I' having count(*) > 0), '') || ';', '') within group (order by i.indschema, i.indname)
          from syscat.indexes i where i.tabschema = t.tabschema and i.tabname = t.tabname and i.indextype in ('REG', 'CLUS') and not exists (select 1 from syscat.constdep d where d.bschema = i.indschema and d.bname = i.indname and d.btype = 'I')), '')
      || coalesce(chr(10) || 'comment on table ' || '"' || replace(rtrim(t.tabschema), '"', '""') || '"' || '.' || '"' || replace(rtrim(t.tabname), '"', '""') || '"' || ' is ' || '''' || replace(t.remarks, '''', '''''') || '''' || ';', '')
      || coalesce((select listagg(clob(chr(10) || 'comment on column ' || '"' || replace(rtrim(t.tabschema), '"', '""') || '"' || '.' || '"' || replace(rtrim(t.tabname), '"', '""') || '"' || '.' || '"' || replace(rtrim(c.colname), '"', '""') || '"' || ' is ' || '''' || replace(c.remarks, '''', '''''') || '''' || ';', 2000000), '') within group (order by c.colno)
          from syscat.columns c where c.tabschema = t.tabschema and c.tabname = t.tabname and c.remarks is not null), '') as txt
    from syscat.tables t where t.type = 'T' and (t.tabschema not like 'SYS%' and t.tabschema not in ('NULLID', 'SQLJ') and (locate_in_string(current path, ',"', -1) = locate_in_string(current path, ',"SYS', -1) or locate(',"' || rtrim(t.tabschema) || '",', current path || ',') > 0)) order by t.tabschema, t.tabname
  do
    call dbms_output.put_line('@@ {"kind":"' || o.kind || '","schema":"' || o.schema_ || '","name":"' || o.name_ || '"' || o.more || '}');
    if o.txt is not null then
      set body = o.txt;
      -- the text, with a "|" before each line, in pieces that the command line processor can print
      set body = '|' || replace(replace(body, chr(13) || chr(10), chr(10)), chr(10), chr(10) || '|');
      while length(body) > 8000 do
        set cut = locate_in_string(varchar(substr(body, 1, 8000), 8000), chr(10), -1);
        if cut > 1 then
          call dbms_output.put_line(varchar(substr(body, 1, cut - 1), 8000));
          set body = substr(body, cut + 1);
        else
          call dbms_output.put_line(varchar(substring(body from 1 for 2000 using codeunits32), 8000));
          set body = '+' || substring(body from 2001 using codeunits32);
        end if;
      end while;
      call dbms_output.put_line(varchar(body, 8000));
    end if;
  end for;
  call dbms_output.put_line('@@ {"count":"table","objects":' || (select count(*) from syscat.tables t where t.type = 'T' and (t.tabschema not like 'SYS%' and t.tabschema not in ('NULLID', 'SQLJ') and (locate_in_string(current path, ',"', -1) = locate_in_string(current path, ',"SYS', -1) or locate(',"' || rtrim(t.tabschema) || '",', current path || ',') > 0))) || '}');
end@
begin
  call dbms_output.put_line('@@ {"count":"column","inside":true,"objects":' || (select count(*) from syscat.columns c join syscat.tables t on t.tabschema = c.tabschema and t.tabname = c.tabname where t.type = 'T' and (t.tabschema not like 'SYS%' and t.tabschema not in ('NULLID', 'SQLJ') and (locate_in_string(current path, ',"', -1) = locate_in_string(current path, ',"SYS', -1) or locate(',"' || rtrim(t.tabschema) || '",', current path || ',') > 0))) || '}');
  call dbms_output.put_line('@@ {"count":"key","inside":true,"objects":' || (select count(*) from syscat.tabconst k join syscat.tables t on t.tabschema = k.tabschema and t.tabname = k.tabname where t.type = 'T' and k.type in ('P', 'U', 'F') and (t.tabschema not like 'SYS%' and t.tabschema not in ('NULLID', 'SQLJ') and (locate_in_string(current path, ',"', -1) = locate_in_string(current path, ',"SYS', -1) or locate(',"' || rtrim(t.tabschema) || '",', current path || ',') > 0))) || '}');
  call dbms_output.put_line('@@ {"count":"check","inside":true,"objects":' || (select count(*) from syscat.checks k join syscat.tables t on t.tabschema = k.tabschema and t.tabname = k.tabname where t.type = 'T' and k.type = 'C' and (t.tabschema not like 'SYS%' and t.tabschema not in ('NULLID', 'SQLJ') and (locate_in_string(current path, ',"', -1) = locate_in_string(current path, ',"SYS', -1) or locate(',"' || rtrim(t.tabschema) || '",', current path || ',') > 0))) || '}');
  call dbms_output.put_line('@@ {"count":"index","inside":true,"objects":' || (select count(*) from syscat.indexes i join syscat.tables t on t.tabschema = i.tabschema and t.tabname = i.tabname where t.type = 'T' and i.indextype in ('REG', 'CLUS') and not exists (select 1 from syscat.constdep d where d.bschema = i.indschema and d.bname = i.indname and d.btype = 'I') and (t.tabschema not like 'SYS%' and t.tabschema not in ('NULLID', 'SQLJ') and (locate_in_string(current path, ',"', -1) = locate_in_string(current path, ',"SYS', -1) or locate(',"' || rtrim(t.tabschema) || '",', current path || ',') > 0))) || '}');
end@

-- ---- views and materialized query tables: their own text -------------------------------------------------------------------

begin
  declare body clob(2m);
  declare cut integer;
  for o as
    select case t.type when 'S' then 'materialized view' else 'view' end as kind, replace(replace(rtrim(t.tabschema), '\', '\\'), '"', '\"') as schema_, replace(replace(rtrim(t.tabname), '\', '\\'), '"', '\"') as name_, varchar('', 1) as more,
      clob(v.text, 2000000) || ';' || coalesce(chr(10) || 'comment on table ' || '"' || replace(rtrim(t.tabschema), '"', '""') || '"' || '.' || '"' || replace(rtrim(t.tabname), '"', '""') || '"' || ' is ' || '''' || replace(t.remarks, '''', '''''') || '''' || ';', '') as txt
    from syscat.tables t join syscat.views v on v.viewschema = t.tabschema and v.viewname = t.tabname
    where t.type in ('V', 'S', 'W') and not exists (select 1 from syscat.indexes i where i.viewschema = t.tabschema and i.viewname = t.tabname) and (t.tabschema not like 'SYS%' and t.tabschema not in ('NULLID', 'SQLJ') and (locate_in_string(current path, ',"', -1) = locate_in_string(current path, ',"SYS', -1) or locate(',"' || rtrim(t.tabschema) || '",', current path || ',') > 0)) order by t.type, t.tabschema, t.tabname
  do
    call dbms_output.put_line('@@ {"kind":"' || o.kind || '","schema":"' || o.schema_ || '","name":"' || o.name_ || '"' || o.more || '}');
    if o.txt is not null then
      set body = o.txt;
      -- the text, with a "|" before each line, in pieces that the command line processor can print
      set body = '|' || replace(replace(body, chr(13) || chr(10), chr(10)), chr(10), chr(10) || '|');
      while length(body) > 8000 do
        set cut = locate_in_string(varchar(substr(body, 1, 8000), 8000), chr(10), -1);
        if cut > 1 then
          call dbms_output.put_line(varchar(substr(body, 1, cut - 1), 8000));
          set body = substr(body, cut + 1);
        else
          call dbms_output.put_line(varchar(substring(body from 1 for 2000 using codeunits32), 8000));
          set body = '+' || substring(body from 2001 using codeunits32);
        end if;
      end while;
      call dbms_output.put_line(varchar(body, 8000));
    end if;
  end for;
  call dbms_output.put_line('@@ {"count":"view","objects":' || (select count(*) from syscat.tables t where t.type in ('V', 'W') and not exists (select 1 from syscat.indexes i where i.viewschema = t.tabschema and i.viewname = t.tabname) and (t.tabschema not like 'SYS%' and t.tabschema not in ('NULLID', 'SQLJ') and (locate_in_string(current path, ',"', -1) = locate_in_string(current path, ',"SYS', -1) or locate(',"' || rtrim(t.tabschema) || '",', current path || ',') > 0))) || '}');
  call dbms_output.put_line('@@ {"count":"materialized view","objects":' || (select count(*) from syscat.tables t where t.type = 'S' and (t.tabschema not like 'SYS%' and t.tabschema not in ('NULLID', 'SQLJ') and (locate_in_string(current path, ',"', -1) = locate_in_string(current path, ',"SYS', -1) or locate(',"' || rtrim(t.tabschema) || '",', current path || ',') > 0))) || '}');
end@

-- ---- procedures and functions: their own text ------------------------------------------------------------------------------

begin
  declare body clob(2m);
  declare cut integer;
  for o as
    select case r.routinetype when 'P' then 'procedure' else 'function' end as kind, replace(replace(rtrim(r.routineschema), '\', '\\'), '"', '\"') as schema_, coalesce(replace(replace(rtrim(r.routinemodulename), '\', '\\'), '"', '\"') || '.', '') || replace(replace(rtrim(r.routinename), '\', '\\'), '"', '\"') as name_,
      ',"arguments":"' || coalesce((select listagg(replace(replace(rtrim(p.parmname), '\', '\\'), '"', '\"') || ' ' || lower(p.typename), ', ') within group (order by p.ordinal) from syscat.routineparms p where p.routineschema = r.routineschema and p.specificname = r.specificname and p.rowtype in ('P', 'O', 'B')), '') || '"'
      || case when r.text is null then ',"unreadable":"program outside the database (' || rtrim(r.language) || ')"' when varchar(substr(r.text, 1, least(length(r.text), 2000)), 2000) like '% WRAPPED SQL%' then ',"unreadable":"wrapped"' else '' end as more,
      case when varchar(substr(r.text, 1, least(length(r.text), 2000)), 2000) like '% WRAPPED SQL%' then null else clob(r.text, 2000000) || ';' end as txt
    from syscat.routines r where r.routinetype in ('P', 'F') and r.origin in ('Q', 'E', 'U') and not exists (select 1 from syscat.modules m where m.moduleid = r.routinemoduleid and m.moduletype = 'P') and (r.routineschema not like 'SYS%' and r.routineschema not in ('NULLID', 'SQLJ') and (locate_in_string(current path, ',"', -1) = locate_in_string(current path, ',"SYS', -1) or locate(',"' || rtrim(r.routineschema) || '",', current path || ',') > 0))
    order by r.routinetype, r.routineschema, r.routinemodulename, r.routinename, r.specificname
  do
    call dbms_output.put_line('@@ {"kind":"' || o.kind || '","schema":"' || o.schema_ || '","name":"' || o.name_ || '"' || o.more || '}');
    if o.txt is not null then
      set body = o.txt;
      -- the text, with a "|" before each line, in pieces that the command line processor can print
      set body = '|' || replace(replace(body, chr(13) || chr(10), chr(10)), chr(10), chr(10) || '|');
      while length(body) > 8000 do
        set cut = locate_in_string(varchar(substr(body, 1, 8000), 8000), chr(10), -1);
        if cut > 1 then
          call dbms_output.put_line(varchar(substr(body, 1, cut - 1), 8000));
          set body = substr(body, cut + 1);
        else
          call dbms_output.put_line(varchar(substring(body from 1 for 2000 using codeunits32), 8000));
          set body = '+' || substring(body from 2001 using codeunits32);
        end if;
      end while;
      call dbms_output.put_line(varchar(body, 8000));
    end if;
  end for;
  call dbms_output.put_line('@@ {"count":"procedure","objects":' || (select count(*) from syscat.routines r where r.routinetype = 'P' and r.routinetype in ('P', 'F') and r.origin in ('Q', 'E', 'U') and not exists (select 1 from syscat.modules m where m.moduleid = r.routinemoduleid and m.moduletype = 'P') and (r.routineschema not like 'SYS%' and r.routineschema not in ('NULLID', 'SQLJ') and (locate_in_string(current path, ',"', -1) = locate_in_string(current path, ',"SYS', -1) or locate(',"' || rtrim(r.routineschema) || '",', current path || ',') > 0))) || '}');
  call dbms_output.put_line('@@ {"count":"function","objects":' || (select count(*) from syscat.routines r where r.routinetype = 'F' and r.routinetype in ('P', 'F') and r.origin in ('Q', 'E', 'U') and not exists (select 1 from syscat.modules m where m.moduleid = r.routinemoduleid and m.moduletype = 'P') and (r.routineschema not like 'SYS%' and r.routineschema not in ('NULLID', 'SQLJ') and (locate_in_string(current path, ',"', -1) = locate_in_string(current path, ',"SYS', -1) or locate(',"' || rtrim(r.routineschema) || '",', current path || ',') > 0))) || '}');
end@

-- ---- modules, and packages in the way of Oracle ----------------------------------------------------------------------------

begin
  declare body clob(2m);
  declare cut integer;
  for o as
    select x.kind, replace(replace(rtrim(x.moduleschema), '\', '\\'), '"', '\"') as schema_, replace(replace(rtrim(x.modulename), '\', '\\'), '"', '\"') as name_, case when varchar(substr(x.text, 1, least(length(x.text), 2000)), 2000) like '% WRAPPED SQL%' then ',"unreadable":"wrapped"' else '' end as more,
      case when varchar(substr(x.text, 1, least(length(x.text), 2000)), 2000) like '% WRAPPED SQL%' then null else clob(x.text, 2000000) || ';' end as txt
    from (select 'module' as kind, m.moduleschema, m.modulename, clob('create module ' || '"' || replace(rtrim(m.moduleschema), '"', '""') || '"' || '.' || '"' || replace(rtrim(m.modulename), '"', '""') || '"', 2000000) as text from syscat.modules m where m.moduletype = 'M'
          union all select 'package', m.moduleschema, m.modulename, clob(m.sourceheader, 2000000) from sysibm.sysmodules m where m.moduletype = 'P'
          union all select 'package body', m.moduleschema, m.modulename, clob(m.sourcebody, 2000000) from sysibm.sysmodules m where m.moduletype = 'P' and length(m.sourcebody) > 0) x
    where (x.moduleschema not like 'SYS%' and x.moduleschema not in ('NULLID', 'SQLJ') and (locate_in_string(current path, ',"', -1) = locate_in_string(current path, ',"SYS', -1) or locate(',"' || rtrim(x.moduleschema) || '",', current path || ',') > 0)) order by x.kind, x.moduleschema, x.modulename
  do
    call dbms_output.put_line('@@ {"kind":"' || o.kind || '","schema":"' || o.schema_ || '","name":"' || o.name_ || '"' || o.more || '}');
    if o.txt is not null then
      set body = o.txt;
      -- the text, with a "|" before each line, in pieces that the command line processor can print
      set body = '|' || replace(replace(body, chr(13) || chr(10), chr(10)), chr(10), chr(10) || '|');
      while length(body) > 8000 do
        set cut = locate_in_string(varchar(substr(body, 1, 8000), 8000), chr(10), -1);
        if cut > 1 then
          call dbms_output.put_line(varchar(substr(body, 1, cut - 1), 8000));
          set body = substr(body, cut + 1);
        else
          call dbms_output.put_line(varchar(substring(body from 1 for 2000 using codeunits32), 8000));
          set body = '+' || substring(body from 2001 using codeunits32);
        end if;
      end while;
      call dbms_output.put_line(varchar(body, 8000));
    end if;
  end for;
  call dbms_output.put_line('@@ {"count":"module","objects":' || (select count(*) from syscat.modules m where m.moduletype = 'M' and (m.moduleschema not like 'SYS%' and m.moduleschema not in ('NULLID', 'SQLJ') and (locate_in_string(current path, ',"', -1) = locate_in_string(current path, ',"SYS', -1) or locate(',"' || rtrim(m.moduleschema) || '",', current path || ',') > 0))) || '}');
  call dbms_output.put_line('@@ {"count":"package","objects":' || (select count(*) from syscat.modules m where m.moduletype = 'P' and (m.moduleschema not like 'SYS%' and m.moduleschema not in ('NULLID', 'SQLJ') and (locate_in_string(current path, ',"', -1) = locate_in_string(current path, ',"SYS', -1) or locate(',"' || rtrim(m.moduleschema) || '",', current path || ',') > 0))) || '}');
  call dbms_output.put_line('@@ {"count":"package body","objects":' || (select count(*) from sysibm.sysmodules m where m.moduletype = 'P' and length(m.sourcebody) > 0 and (m.moduleschema not like 'SYS%' and m.moduleschema not in ('NULLID', 'SQLJ') and (locate_in_string(current path, ',"', -1) = locate_in_string(current path, ',"SYS', -1) or locate(',"' || rtrim(m.moduleschema) || '",', current path || ',') > 0))) || '}');
end@

-- ---- triggers: their own text ----------------------------------------------------------------------------------------------

begin
  declare body clob(2m);
  declare cut integer;
  for o as
    select 'trigger' as kind, replace(replace(rtrim(g.trigschema), '\', '\\'), '"', '\"') as schema_, replace(replace(rtrim(g.trigname), '\', '\\'), '"', '\"') as name_,
      ',"on":"' || replace(replace(rtrim(g.tabname), '\', '\\'), '"', '\"') || '"' || case when varchar(substr(g.text, 1, least(length(g.text), 2000)), 2000) like '% WRAPPED SQL%' then ',"unreadable":"wrapped"' else '' end as more,
      case when varchar(substr(g.text, 1, least(length(g.text), 2000)), 2000) like '% WRAPPED SQL%' then null else clob(g.text, 2000000) || ';' || case when g.enabled = 'N' then chr(10) || '-- the trigger is switched off' else '' end end as txt
    from syscat.triggers g where (g.trigschema not like 'SYS%' and g.trigschema not in ('NULLID', 'SQLJ') and (locate_in_string(current path, ',"', -1) = locate_in_string(current path, ',"SYS', -1) or locate(',"' || rtrim(g.trigschema) || '",', current path || ',') > 0)) order by g.trigschema, g.trigname
  do
    call dbms_output.put_line('@@ {"kind":"' || o.kind || '","schema":"' || o.schema_ || '","name":"' || o.name_ || '"' || o.more || '}');
    if o.txt is not null then
      set body = o.txt;
      -- the text, with a "|" before each line, in pieces that the command line processor can print
      set body = '|' || replace(replace(body, chr(13) || chr(10), chr(10)), chr(10), chr(10) || '|');
      while length(body) > 8000 do
        set cut = locate_in_string(varchar(substr(body, 1, 8000), 8000), chr(10), -1);
        if cut > 1 then
          call dbms_output.put_line(varchar(substr(body, 1, cut - 1), 8000));
          set body = substr(body, cut + 1);
        else
          call dbms_output.put_line(varchar(substring(body from 1 for 2000 using codeunits32), 8000));
          set body = '+' || substring(body from 2001 using codeunits32);
        end if;
      end while;
      call dbms_output.put_line(varchar(body, 8000));
    end if;
  end for;
  call dbms_output.put_line('@@ {"count":"trigger","objects":' || (select count(*) from syscat.triggers g where (g.trigschema not like 'SYS%' and g.trigschema not in ('NULLID', 'SQLJ') and (locate_in_string(current path, ',"', -1) = locate_in_string(current path, ',"SYS', -1) or locate(',"' || rtrim(g.trigschema) || '",', current path || ',') > 0))) || '}');
end@

-- ---- sequences, types, variables and aliases -------------------------------------------------------------------------------

begin
  declare body clob(2m);
  declare cut integer;
  for o as
    select x.kind, replace(replace(rtrim(x.s), '\', '\\'), '"', '\"') as schema_, replace(replace(rtrim(x.n), '\', '\\'), '"', '\"') as name_, varchar('', 1) as more, clob(x.txt || ';', 32000) as txt
    from (
      -- how a sequence counts, never where it stands
      select 'sequence' as kind, q.seqschema as s, q.seqname as n, 'create sequence ' || '"' || replace(rtrim(q.seqschema), '"', '""') || '"' || '.' || '"' || replace(rtrim(q.seqname), '"', '""') || '"' || ' start with ' || trim(char(q.start)) || ' increment by ' || trim(char(q.increment)) || ' minvalue ' || trim(char(q.minvalue)) || ' maxvalue ' || trim(char(q.maxvalue)) || case when q.cycle = 'Y' then ' cycle' else '' end || ' cache ' || q.cache as txt
        from syscat.sequences q where q.seqtype = 'S'
      union all select 'type', y.typeschema, y.typename, 'create type ' || '"' || replace(rtrim(y.typeschema), '"', '""') || '"' || '.' || '"' || replace(rtrim(y.typename), '"', '""') || '"'
          || case y.metatype when 'T' then ' as ' || lower(y.sourcename) || case when y.sourcename = 'DECIMAL' then '(' || y.length || ', ' || y.scale || ')' when y.sourcename in ('VARCHAR', 'CHARACTER', 'CLOB', 'BLOB') then '(' || y.length || ')' else '' end
               when 'A' then ' as ' || lower(y.sourcename) || ' array[]' when 'F' then ' as row (' || coalesce((select listagg('"' || replace(rtrim(f.fieldname), '"', '""') || '"' || ' ' || lower(f.typename), ', ') within group (order by f.ordinal) from syscat.rowfields f where f.typeschema = y.typeschema and f.typename = y.typename), '') || ')'
               when 'R' then ' as (' || coalesce((select listagg('"' || replace(rtrim(a.attr_name), '"', '""') || '"' || ' ' || lower(a.attr_typename), ', ') within group (order by a.ordinal) from syscat.attributes a where a.typeschema = y.typeschema and a.typename = y.typename), '') || ')' else ' /* ' || y.metatype || ' */' end
        from syscat.datatypes y where y.metatype <> 'S' and y.typemodulename is null
      union all select 'variable', v.varschema, v.varname, 'create variable ' || '"' || replace(rtrim(v.varschema), '"', '""') || '"' || '.' || '"' || replace(rtrim(v.varname), '"', '""') || '"' || ' ' || case when v.typeschema not like 'SYS%' then '"' || replace(rtrim(v.typeschema), '"', '""') || '"' || '.' || '"' || replace(rtrim(v.typename), '"', '""') || '"' else lower(v.typename)
        || case when v.typename in ('VARCHAR', 'CHARACTER', 'CLOB', 'BLOB', 'DBCLOB', 'GRAPHIC', 'VARGRAPHIC', 'BINARY', 'VARBINARY', 'TIMESTAMP') then '(' || case when v.typename = 'TIMESTAMP' then v.scale else v.length end || ')'
                when v.typename = 'DECIMAL' then '(' || v.length || ', ' || v.scale || ')' when v.typename = 'DECFLOAT' then case when v.length = 8 then '(16)' else '(34)' end else '' end
        end || coalesce(' default ' || varchar(v.default, 8000), '')
        from syscat.variables v where v.varmodulename is null
      union all select 'synonym', t.tabschema, t.tabname, case t.type when 'A' then 'create alias ' || '"' || replace(rtrim(t.tabschema), '"', '""') || '"' || '.' || '"' || replace(rtrim(t.tabname), '"', '""') || '"' || ' for ' || '"' || replace(rtrim(t.base_tabschema), '"', '""') || '"' || '.' || '"' || replace(rtrim(t.base_tabname), '"', '""') || '"' else 'create nickname ' || '"' || replace(rtrim(t.tabschema), '"', '""') || '"' || '.' || '"' || replace(rtrim(t.tabname), '"', '""') || '"' || ' /* a table of a linked database */' end
        from syscat.tables t where t.type in ('A', 'N')
    ) x where (x.s not like 'SYS%' and x.s not in ('NULLID', 'SQLJ') and (locate_in_string(current path, ',"', -1) = locate_in_string(current path, ',"SYS', -1) or locate(',"' || rtrim(x.s) || '",', current path || ',') > 0)) order by x.kind, x.s, x.n
  do
    call dbms_output.put_line('@@ {"kind":"' || o.kind || '","schema":"' || o.schema_ || '","name":"' || o.name_ || '"' || o.more || '}');
    if o.txt is not null then
      set body = o.txt;
      -- the text, with a "|" before each line, in pieces that the command line processor can print
      set body = '|' || replace(replace(body, chr(13) || chr(10), chr(10)), chr(10), chr(10) || '|');
      while length(body) > 8000 do
        set cut = locate_in_string(varchar(substr(body, 1, 8000), 8000), chr(10), -1);
        if cut > 1 then
          call dbms_output.put_line(varchar(substr(body, 1, cut - 1), 8000));
          set body = substr(body, cut + 1);
        else
          call dbms_output.put_line(varchar(substring(body from 1 for 2000 using codeunits32), 8000));
          set body = '+' || substring(body from 2001 using codeunits32);
        end if;
      end while;
      call dbms_output.put_line(varchar(body, 8000));
    end if;
  end for;
  call dbms_output.put_line('@@ {"count":"sequence","objects":' || (select count(*) from syscat.sequences q where q.seqtype = 'S' and (q.seqschema not like 'SYS%' and q.seqschema not in ('NULLID', 'SQLJ') and (locate_in_string(current path, ',"', -1) = locate_in_string(current path, ',"SYS', -1) or locate(',"' || rtrim(q.seqschema) || '",', current path || ',') > 0))) || '}');
  call dbms_output.put_line('@@ {"count":"type","objects":' || (select count(*) from syscat.datatypes y where y.metatype <> 'S' and y.typemodulename is null and (y.typeschema not like 'SYS%' and y.typeschema not in ('NULLID', 'SQLJ') and (locate_in_string(current path, ',"', -1) = locate_in_string(current path, ',"SYS', -1) or locate(',"' || rtrim(y.typeschema) || '",', current path || ',') > 0))) || '}');
  call dbms_output.put_line('@@ {"count":"variable","objects":' || (select count(*) from syscat.variables v where v.varmodulename is null and (v.varschema not like 'SYS%' and v.varschema not in ('NULLID', 'SQLJ') and (locate_in_string(current path, ',"', -1) = locate_in_string(current path, ',"SYS', -1) or locate(',"' || rtrim(v.varschema) || '",', current path || ',') > 0))) || '}');
  call dbms_output.put_line('@@ {"count":"synonym","objects":' || (select count(*) from syscat.tables t where t.type in ('A', 'N') and (t.tabschema not like 'SYS%' and t.tabschema not in ('NULLID', 'SQLJ') and (locate_in_string(current path, ',"', -1) = locate_in_string(current path, ',"SYS', -1) or locate(',"' || rtrim(t.tabschema) || '",', current path || ',') > 0))) || '}');
end@

-- ---- the names of linked databases (no address, no user, no password) ------------------------------------------------------

begin
  for o as select replace(replace(rtrim(s.servername), '\', '\\'), '"', '\"') as name_, '"' || replace(rtrim(s.servername), '"', '""') || '"' as quoted, rtrim(coalesce(s.servertype, s.wrapname)) as how from syscat.servers s order by s.servername do
    call dbms_output.put_line('@@ {"kind":"linked database","schema":null,"name":"' || o.name_ || '"}' || chr(10) || '|create server ' || o.quoted || ' type ' || o.how || ';' || chr(10) || '|-- its address and logins are left out');
  end for;
  call dbms_output.put_line('@@ {"count":"linked database","objects":' || (select count(*) from syscat.servers) || '}');
end@

-- ---- scheduled jobs: only where the task scheduler of Db2 was set up (its list is SYSTOOLS.ADMIN_TASK_LIST) ----------------

begin
  declare done, n integer default 0;
  declare v_name varchar(256);
  declare v_schedule varchar(1024);
  declare v_call varchar(512);
  declare s1 statement;
  declare c1 cursor for s1;
  declare continue handler for not found set done = 1;
  if exists (select 1 from syscat.tables where tabschema = 'SYSTOOLS' and tabname = 'ADMIN_TASK_LIST') then
    prepare s1 from 'select name, coalesce(schedule, ''once''), rtrim(procedure_schema) || ''.'' || procedure_name from systools.admin_task_list order by taskid';
    open c1;
    fetch c1 into v_name, v_schedule, v_call;
    while done = 0 do
      set n = n + 1;
      call dbms_output.put_line('@@ {"kind":"scheduled job","schema":null,"name":"' || replace(replace(rtrim(v_name), '\', '\\'), '"', '\"') || '"}' || chr(10) || '|-- ' || v_schedule || chr(10) || '|call ' || v_call || ' /* its input is left out */;');
      fetch c1 into v_name, v_schedule, v_call;
    end while;
    close c1;
  end if;
  call dbms_output.put_line('@@ {"count":"scheduled job","objects":' || n || '}');
end@

-- ---- the end ---------------------------------------------------------------------------------------------------------------

begin
  call dbms_output.put_line('@@ {"end":true}');
end@
rollback@
