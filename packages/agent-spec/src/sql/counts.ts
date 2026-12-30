/**
 * What the databases answered about their own functions (SQL Server 2022, MySQL 8.4, MariaDB 11.8, Oracle 23.26): how many values each one takes, and which
 * words are no function. In PostgreSQL a user may add another `length` with two values, so there only NULLIF is
 * counted, which is a word of the language.
 */
import type { SqlDatabase } from './words.ts'

const OF_MYSQL_AND_MARIADB = `
  abs:1 acos:1 adddate:2 addtime:2 asin:1 atan:1-2 bin:1 bit_and:1 bit_count:1 bit_length:1 bit_or:1 bit_xor:1 ceil:1 ceiling:1 char_length:1 character_length:1 coalesce:1+ concat:1+ concat_ws:2+ conv:3 convert_tz:3 cos:1 cot:1
  curdate:0 database:0 datediff:2 dayname:1 dayofmonth:1 dayofweek:1 dayofyear:1 degrees:1 elt:2+ exp:1 field:2+ find_in_set:2 floor:1 format:2-3 from_base64:1 from_days:1 from_unixtime:1-2 greatest:2+ hex:1 if:3 ifnull:2
  inet_aton:1 inet_ntoa:1 instr:2 isnull:1 json_arrayagg:1 json_contains:2-3 json_depth:1 json_extract:2+ json_keys:1-2 json_objectagg:2 json_quote:1 json_remove:2+ json_type:1 json_unquote:1 json_valid:1 last_day:1 last_insert_id:0-1
  lcase:1 least:2+ left:2 length:1 ln:1 locate:2-3 log:1-2 log10:1 log2:1 lower:1 ltrim:1 makedate:2 maketime:3 max:1 md5:1 microsecond:1 min:1 mod:2 monthname:1 nullif:2 pi:0 pow:2 power:2 quarter:1 radians:1 rand:0-1 repeat:2
  replace:3 reverse:1 right:2 round:1-2 rtrim:1 sec_to_time:1 sha1:1 sha2:2 sign:1 sin:1 soundex:1 space:1 sqrt:1 std:1 stddev:1 stddev_pop:1 stddev_samp:1 str_to_date:2 strcmp:2 subdate:2 substring_index:3 subtime:2 sum:1 tan:1
  time_format:2 time_to_sec:1 timediff:2 timestampadd:3 timestampdiff:3 to_base64:1 to_days:1 to_seconds:1 truncate:2 ucase:1 unhex:1 unix_timestamp:0-1 upper:1 uuid:0 var_pop:1 var_samp:1 variance:1 week:1-2 weekday:1 weekofyear:1
  yearweek:1-2
`
const COUNTS: Readonly<Record<SqlDatabase, string>> = {
  postgres: 'nullif:2',
  sqlserver: `
    abs:1 acos:1 approx_count_distinct:1 ascii:1 asin:1 atan:1 atn2:2 avg:1 ceiling:1 char:1 charindex:2-3 coalesce:2+ col_length:2 col_name:2 compress:1 concat:2+ concat_ws:3+ cos:1 cot:1 count:1 count_big:1 datalength:1 date_bucket:3-4
    dateadd:3 datediff:3 datediff_big:3 datefromparts:3 datename:2 datepart:2 datetime2fromparts:8 datetimefromparts:7 datetrunc:2 day:1 db_id:0-1 db_name:0-1 decompress:1 degrees:1 difference:2 eomonth:1-2 error_line:0 error_message:0
    error_number:0 error_procedure:0 error_severity:0 error_state:0 exp:1 floor:1 format:2-3 formatmessage:1+ getdate:0 getutcdate:0 greatest:1+ grouping:1 hashbytes:2 host_name:0 ident_current:1 isdate:1 isjson:1-2 isnull:2 isnumeric:1
    json_modify:3 json_path_exists:2 json_query:1-2 lag:1-3 lead:1-3 least:1+ left:2 len:1 log:1-2 log10:1 lower:1 ltrim:1-2 max:1 min:1 month:1 nchar:1 newid:0 newsequentialid:0 ntile:1 nullif:2 object_id:1-2 object_name:1-2 parsename:2
    patindex:2 percentile_cont:1 percentile_disc:1 pi:0 power:2 quotename:1-2 radians:1 rand:0-1 rank:0 dense_rank:0 row_number:0 percent_rank:0 cume_dist:0 replace:3 replicate:2 reverse:1 right:2 round:2-3 rtrim:1-2 schema_id:0-1
    schema_name:0-1 scope_identity:0 sign:1 sin:1 soundex:1 space:1 sqrt:1 square:1 stdev:1 stdevp:1 str:1-3 string_agg:2 string_escape:2 stuff:4 substring:3 sum:1 suser_sname:0-1 switchoffset:2 sysdatetime:0 sysdatetimeoffset:0
    sysutcdatetime:0 tan:1 timefromparts:5 todatetimeoffset:2 translate:3 trim:1 unicode:1 upper:1 user_name:0-1 var:1 varp:1 xact_state:0 year:1
  `,
  mysql: `${OF_MYSQL_AND_MARIADB} date_format:2 lpad:3 rpad:3 any_value:1`,
  mariadb: `${OF_MYSQL_AND_MARIADB} date_format:2-3 lpad:2-3 rpad:2-3 json_value:2 json_query:2 nvl:2 nvl2:3 add_months:2`,
  oracle: `
    abs:1 acos:1 add_months:2 ascii:1 asciistr:1 asin:1 atan:1 atan2:2 avg:1 bitand:2 cardinality:1 ceil:1 chartorowid:1 chr:1 coalesce:2+ compose:1 concat:2+ corr:2 cos:1 cosh:1 count:1 covar_pop:2 covar_samp:2
    dateadd:3 datediff:3-4 decode:3+ decompose:1-2 dump:1-4 empty_blob:0 empty_clob:0 exp:1 floor:1 from_tz:2 group_id:0 grouping:1 hextoraw:1 initcap:1 instr:2-4 instrb:2-4 lag:1-3 last_day:1 lead:1-3 length:1
    lengthb:1 listagg:1-2 ln:1 lnnvl:1 log:2 lower:1 lpad:2-3 ltrim:1-2 max:1 median:1 min:1 mod:2 months_between:2 nanvl:2 new_time:3 next_day:2 nls_initcap:1-2 nls_lower:1-2 nls_upper:1-2 nlssort:1-2 ntile:1
    nullif:2 numtodsinterval:2 numtoyminterval:2 nvl:2 nvl2:3 power:2 ratio_to_report:1 rawtohex:1 regexp_count:2-4 regexp_instr:2-7 regexp_like:2-3 regexp_replace:2-6 regexp_substr:2-6 remainder:2 replace:2-3
    reverse:1 round:1-2 row_number:0 rowidtochar:1 rpad:2-3 rtrim:1-2 sign:1 sin:1 sinh:1 soundex:1 sqrt:1 standard_hash:1-2 stats_mode:1 stddev:1 stddev_pop:1 stddev_samp:1 substr:2-3 substrb:2-3 sum:1
    sys_context:2-3 sys_extract_utc:1 sys_guid:0 tan:1 tanh:1 to_binary_double:1-3 to_binary_float:1-3 to_char:1-3 to_date:1-3 to_dsinterval:1-2 to_nchar:1-3 to_number:1-3 to_timestamp:1-3 to_timestamp_tz:1-3
    to_yminterval:1 translate:3 trunc:1-2 tz_offset:1 unistr:1 upper:1 userenv:1 var_pop:1 var_samp:1 variance:1 vsize:1
  `,
}

type Count = readonly [least: number, most: number]
const read = (text: string): ReadonlyMap<string, Count> =>
  new Map(
    text.trim().split(/\s+/).filter(Boolean).map((one) => {
      const [name, count] = one.split(':') as [string, string]
      const [least, most] = count.replace('+', '').split('-').map(Number) as [number, number?]
      return [name, [least, count.endsWith('+') ? Infinity : (most ?? least)]] as const
    }),
  )
const known = new Map<SqlDatabase, ReadonlyMap<string, Count>>()

/** How many values a function of this database takes. Undefined: nobody knows it here, or it takes as many as you like. */
export function countOf(database: SqlDatabase, name: string): Count | undefined {
  let counts = known.get(database)
  if (!counts) known.set(database, (counts = read(COUNTS[database])))
  return counts.get(name)
}

const words = (text: string): ReadonlySet<string> => new Set(text.trim().split(/\s+/))
const NONE: ReadonlySet<string> = new Set()

/** Words of the language that may be the name of a column, but behind which no bracket may open: MySQL reads `random()` as a mistake. */
export const NO_FUNCTIONS: Readonly<Record<SqlDatabase, ReadonlySet<string>>> = {
  // kinds of values: PostgreSQL reads `timestamp('2026-01-31')` as a kind with a length
  postgres: words('bigint bit boolean char character dec decimal float int integer national nchar numeric real smallint time timestamp varchar'),
  sqlserver: NONE,
  mysql: words(`
    account action active admin after against aggregate algorithm always any array at attribute auto auto_increment backup begin block bool boolean btree buckets bulk byte cache cascaded chain changed channel checksum cipher client clone close
    code columns comment commit committed compact completion component compressed compression connection consistent contains context cpu current data datafile datetime deallocate definer definition description diagnostics directory disable
    discard disk do duplicate dynamic enable encryption end ends enforced engine engines enum error errors escape event events every exchange exclude execute expansion expire export extended factor faults fields file filter finish first fixed
    flush following follows found full general generate geometry global grants handler hash help histogram history host hosts identified import inactive indexes initial instance invisible invoker io isolation issuer json language last leaves
    less level list local locked locks logs manual master medium member memory merge migrate mode modify names national nchar nested never new next no nodegroup none nowait number nvarchar off offset oj old one only open optional options
    ordinality organization others owner page parallel parser partial partitioning partitions password path persist phase plugin plugins port precedes preceding prepare preserve prev privileges process processlist profile profiles proxy query
    quick random rebuild recover redundant reference registration relay reload remove reorganize repair repeatable replica replicas replication reset resource respect restart restore resume retain returning returns reuse role rollback rollup
    rotate routine rtree savepoint schedule secondary security serial serializable server session share shutdown signed simple skip slave slow snapshot socket some sounds source stacked start starts status stop storage stream string subject
    subpartition super suspend swaps switches tables tablespace temporary temptable text than ties tls transaction triggers type types unbounded uncommitted undefined unicode uninstall unknown unregister until upgrade url validation value
    variables view visible wait warnings without work wrapper xa xml zone
  `),
  mariadb: words(`
    any backup begin binlog bit bool boolean byte cache checkpoint checksum clob close code comment commit compressed datetime deallocate do end enum examined exclude execute fixed flush following follows get global handler help ignored
    install json language local medium names national nchar no number nvarchar open options option others parser period port precedes preceding prepare raw record remove repair replica replicas reset restore role rollback savepoint security
    serial session server shutdown signed slave slaves some soname sounds stored start stop text ties unbounded unicode uninstall upgrade varchar2 window wrapper xa
  `),
  // kinds of values too: `date('2026-01-31')`, `char(65)`
  oracle: words('char date varchar varchar2 number integer decimal float smallint row insert'),
}

/** What a model writes where the count does not fit, and what belongs there. */
export const COUNT_HINTS: Readonly<Partial<Record<SqlDatabase, Readonly<Record<string, string>>>>> = {
  sqlserver: {
    datediff: 'Write DATEDIFF(day, the beginning, the end)', dateadd: 'Write DATEADD(day, 7, the date)', substring: 'Write SUBSTRING(text, start, length)', isnull: 'Write ISNULL(value, 0), or value IS NULL', round: 'Write ROUND(value, 0)',
    trim: 'Write TRIM(\'ab\' FROM text)', concat: 'Write the value alone, or CONCAT(a, b)', max: 'Write GREATEST for the largest of several values', min: 'Write LEAST for the smallest of several values', count: 'Write COUNT(*), or CONCAT for several columns behind DISTINCT',
    date_bucket: 'Write DATE_BUCKET(day, 7, the date)',
  },
  mysql: { datediff: 'It gives days: write TIMESTAMPDIFF(HOUR, the beginning, the end) for another unit', isnull: 'Write IFNULL(value, 0)', max: 'Write GREATEST for the largest of several values', min: 'Write LEAST for the smallest of several values' },
  mariadb: { datediff: 'It gives days: write TIMESTAMPDIFF(HOUR, the beginning, the end) for another unit', isnull: 'Write IFNULL(value, 0)', max: 'Write GREATEST for the largest of several values', min: 'Write LEAST for the smallest of several values' },
  oracle: { nvl: 'Write COALESCE for more than two values', count: 'Write COUNT(*), or join the columns with || behind DISTINCT', max: 'Write GREATEST for the largest of several values', min: 'Write LEAST for the smallest of several values' },
}
