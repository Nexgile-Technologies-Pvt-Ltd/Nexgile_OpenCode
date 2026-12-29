/** The words of the statements that make, change and drop tables, for each kind of database, as the databases themselves answer them. */
import type { SqlDatabase } from './words.ts'
import { set } from './reader.ts'

type Words = Readonly<Record<SqlDatabase, ReadonlySet<string>>>

const OF_MYSQL = 'database event function index procedure role schema server table tablespace trigger user view'
/** The first word of everything that can be made, changed or dropped. A database knows only some of them. */
export const THINGS: Words = {
  postgres: set(`
    access aggregate cast collation conversion database default domain event extension foreign function group index language large materialized operator owned policy procedural procedure publication role routine rule schema sequence server
    statistics subscription system table tablespace text transform trigger trusted type user view
  `),
  sqlserver: set(`
    aggregate application assembly asymmetric authorization availability broker certificate column columnstore contract credential cryptographic database default endpoint event external federation fulltext function index json login master message
    partition procedure proc queue remote resource role route rule schema search security selective sequence server service signature spatial statistics symmetric synonym table trigger type user vector view workload xml
  `),
  mysql: set(`${OF_MYSQL} instance library logfile prepare resource spatial undo`),
  mariadb: set(`${OF_MYSQL} logfile package prepare sequence spatial`),
  oracle: set(`
    analytic attribute audit assertion certificate cluster context controlfile database dimension directory diskgroup domain edition flashback function hierarchy index indextype inmemory java json key library lockdown logical materialized mle
    operator outline package pfile pluggable pmem policy procedure profile property public resource restore role rollback schema sequence session spfile synonym system table tablespace trigger true type unified user vector view
  `),
}
export const WORDS_BEFORE_A_KIND = set('or replace alter ignore global local temporary temp unlogged external private public materialized recursive unique clustered nonclustered bitmap fulltext spatial force noforce editionable noneditionable definer invoker sql security algorithm merge temptable undefined shared duplicated sharded immutable blockchain json foreign columnstore online offline primary xml vector')

const KEYS_OF_MYSQL = 'null key unique auto_increment visible invisible column_format fixed dynamic storage disk memory engine_attribute secondary_engine_attribute srid virtual stored persistent enforced serial value using btree hash rtree key_block_size with parser first after character charset ascii unicode binary'
/** What may stand behind the kind of a column, or behind a rule, beside what is read there word by word. */
export const RULES: Words = {
  postgres: set('null unique nulls distinct storage compression using index tablespace with deferrable initially deferred immediate enforced no inherit options stored virtual include where without overlaps valid period'),
  sqlserver: set('null unique clustered nonclustered hash columnstore with on filestream_on sparse rowguidcol identity persisted hidden masked encrypted filestream index include where column_set for all_sparse_columns values order replication'),
  mysql: set(KEYS_OF_MYSQL),
  mariadb: set(`${KEYS_OF_MYSQL} without system versioning compressed ref_system_id ignored hidden clustering m distance`),
  oracle: set(`
    null unique using index enable disable validate novalidate rely norely deferrable initially deferred immediate visible invisible encrypt decrypt identified by no salt sort virtual evaluation edition unusable beginning current exceptions into tablespace
    storage pctfree pctused initrans maxtrans logging nologging compute statistics online reverse local global parallel noparallel compress nocompress scope is with rowid annotations domain reservable keep segment creation parameters user for
    materialized pctversion immutable strict precheck noprecheck
  `),
}
/** Behind these stands one name, number or text. */
export const FOLLOWED_BY_ONE: Words = {
  postgres: set('storage compression tablespace'),
  sqlserver: set('on filestream_on index for'),
  mysql: set('column_format storage engine_attribute secondary_engine_attribute srid using key_block_size parser after charset set'),
  mariadb: set('column_format storage engine_attribute srid using key_block_size parser after charset ref_system_id m distance clustering set'),
  oracle: set('into tablespace pctfree pctused initrans maxtrans using by domain edition parallel compress is segment'),
}
const OPTIONS_OF_MYSQL = 'autoextend_size auto_increment avg_row_length character charset checksum collate comment compression connection data default delay_key_write encryption engine engine_attribute index insert_method key_block_size max_rows min_rows pack_keys partition password row_format secondary_engine secondary_engine_attribute start stats_auto_recalc stats_persistent stats_sample_pages storage tablespace type union table_checksum'
/** The words behind the columns of a table: how the table is kept. */
export const TABLE_OPTIONS: Words = {
  postgres: set('inherits partition using with without on tablespace'),
  sqlserver: set('on textimage_on filestream_on with as'),
  mysql: set(OPTIONS_OF_MYSQL),
  mariadb: set(`${OPTIONS_OF_MYSQL} encrypted encryption_key_id ietf_quotes page_checksum page_compressed page_compression_level sequence transactional with without vector`),
  // Oracle has more than anybody can count, and its own look at them
  oracle: set('on organization of tablespace partition storage pctfree pctused initrans cluster segment compress nocompress logging nologging parent parallel noparallel cache nocache row usage shared for default annotations'),
}
/** The first word of each change of a table. */
export const ACTIONS: Words = {
  postgres: set('add alter attach cluster detach disable drop enable force inherit merge no not of options owner rename replica reset set split validate'),
  sqlserver: set('add alter check disable drop enable merge nocheck rebuild set split switch with'),
  mysql: set(`${OPTIONS_OF_MYSQL} add algorithm alter analyze change check coalesce convert disable discard drop enable exchange force import lock modify optimize order rebuild remove rename reorganize repair secondary_load secondary_unload truncate with without`),
  mariadb: set(`
    ${OPTIONS_OF_MYSQL} add algorithm alter analyze change check coalesce convert disable discard drop enable encrypted encryption_key_id exchange force ietf_quotes import lock modify nowait online optimize order page_checksum page_compressed
    page_compression_level rebuild remove rename reorganize repair sequence transactional truncate wait with without
  `),
  oracle: set(`
    add allocate annotations cache cluster coalesce compress deallocate default disable drop enable exchange flashback for ilm indexing initrans inmemory logging maxtrans memoptimize merge minimize modify monitoring move no nocache nocompress
    nologging nominimize nomonitoring noparallel parallel pctfree pctused read rename result_cache row segment set shrink split storage supplemental truncate upgrade usage
  `),
}
