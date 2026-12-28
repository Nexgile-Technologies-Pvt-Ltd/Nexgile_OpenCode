/**
 * The words of each kind of database that no name of a table, of a column or of an alias may be without quotes, as the databases themselves answer it: each
 * word was asked of PostgreSQL 16, SQL Server 2022, MySQL 8.4, MariaDB 11.8 and Oracle 23ai (`select a from <word>`).
 */
export const SQL_DATABASES = ['postgres', 'sqlserver', 'mysql', 'mariadb', 'oracle'] as const
export type SqlDatabase = (typeof SQL_DATABASES)[number]
export const SQL_DATABASE_NAMES: Readonly<Record<SqlDatabase, string>> = { postgres: 'PostgreSQL', sqlserver: 'SQL Server', mysql: 'MySQL', mariadb: 'MariaDB', oracle: 'Oracle' }

const words = (text: string): ReadonlySet<string> => new Set(text.trim().split(/\s+/))

/** MySQL and MariaDB have most of them in common. */
const OF_BOTH = `
    accessible add all alter analyze and as asc asensitive before between bigint binary blob both by call cascade case change char character check
    collate column condition constraint continue convert create cross current_date current_time current_timestamp current_user cursor databases
    day_hour day_microsecond day_minute day_second dec decimal declare default delayed delete desc describe deterministic distinct distinctrow div
    double drop each else elseif enclosed escaped except exists exit explain false fetch float float4 float8 for force foreign from fulltext grant
    group having high_priority hour_microsecond hour_minute hour_second if ignore in index infile inner inout insensitive insert int int1 int2 int3
    int4 int8 integer intersect interval into is iterate join key keys kill leading leave left like limit linear lines load localtime localtimestamp
    lock long longblob longtext loop low_priority match maxvalue mediumblob mediumint mediumtext middleint minute_microsecond minute_second mod
    modifies natural no_write_to_binlog not null numeric on optimize optionally or order out outer outfile over partition precision primary procedure
    purge range read read_write reads real recursive references regexp release rename repeat replace require resignal restrict return revoke right
    rlike rows schemas second_microsecond select sensitive separator set show signal smallint spatial specific sql sql_big_result sql_calc_found_rows
    sql_small_result sqlexception sqlstate sqlwarning ssl starting straight_join table terminated then tinyblob tinyint tinytext to trailing trigger
    true undo union unique unlock unsigned update usage use using utc_date utc_time utc_timestamp values varbinary varchar varcharacter varying when
    where while with write xor year_month zerofill
`
export const RESERVED: Readonly<Record<SqlDatabase, ReadonlySet<string>>> = {
  postgres: words(`
    all analyse analyze and any array as asc asymmetric authorization binary both case cast check collate collation column concurrently constraint
    create cross default deferrable desc distinct do else end except false fetch for foreign freeze from full grant group having ilike in initially
    inner intersect into is isnull join lateral leading left like limit natural not notnull null offset on only or order outer overlaps placing
    primary references returning right select similar some symmetric table tablesample then to trailing true union unique using variadic verbose when
    where window with
  `),
  sqlserver: words(`
    add all alter and any as asc authorization backup begin between break browse bulk by cascade case check checkpoint close clustered coalesce
    collate column commit compute constraint contains containstable continue convert create cross current current_date current_time current_timestamp
    current_user cursor database dbcc deallocate declare default delete deny desc distinct distributed double drop else end errlvl escape except exec
    execute exists exit external fetch file fillfactor for foreign freetext freetexttable from full function goto grant group having holdlock identity
    identity_insert identitycol if in index inner insert intersect into is join key kill left like lineno merge national nocheck nonclustered not null
    nullif of off offsets on open opendatasource openquery openrowset openxml option or order outer over percent pivot plan primary print proc
    procedure public raiserror read readtext reconfigure references replication restore restrict return revert revoke right rollback rowcount
    rowguidcol rule save schema select semantickeyphrasetable semanticsimilaritydetailstable semanticsimilaritytable session_user set setuser shutdown
    some statistics system_user table tablesample textsize then to top tran transaction trigger truncate try_convert tsequal union unique unpivot
    update updatetext use user values varying view waitfor when where while with writetext
  `),
  oracle: words(`
    access add all alter and any as asc audit between by char check cluster column comment compress connect create current date decimal default delete
    desc distinct drop else except exclusive exists file float for from grant group having identified immediate in increment index initial insert
    integer intersect into is level like lock long maxextents minus mlslabel mode modify noaudit nocompress not nowait null number of offline on
    online option or order pctfree prior public raw rename resource revoke row rowid rownum rows select session set share size smallint start
    successful synonym sysdate table then to trigger uid union unique update user validate values varchar varchar2 view whenever where with
  `),
  mysql: words(`${OF_BOTH}
    cube cume_dist database dense_rank empty first_value function generated get grouping groups io_after_gtids io_before_gtids json_table lag
    last_value lateral lead nth_value ntile of optimizer_costs option percent_rank qualify rank row row_number schema stored system tablesample
    virtual window
  `),
  mariadb: words(`${OF_BOTH}
    current_role delete_domain_id do_domain_ids ignore_domain_ids master_demote_to_replica master_demote_to_slave offset page_checksum parse_vcol_expr
    portion ref_system_id returning sql_after_gtids sql_before_gtids stats_auto_recalc stats_persistent stats_sample_pages vector
  `),
}

/** What PostgreSQL does not take as the name of a column without "as". After "as" it takes every word. */
export const NO_BARE_LABEL = words(`
    array as char character create day except fetch filter for from grant group having hour intersect into limit minute month offset on order over
    overlaps precision returning second to union varying where window with within without year
`)

/**
 * The functions of SQL Server. One of the user has the name of its schema before it (`dbo.lastOrder(…)`), so a name alone that is not here is none:
 * mostly the function of another database.
 */
export const FUNCTIONS_OF_SQL_SERVER = words(`
    abs acos app_name applock_mode applock_test approx_count_distinct approx_percentile_cont approx_percentile_disc ascii asin assemblyproperty
    asymkey_id asymkeyproperty atan atn2 avg base64_decode base64_encode binary_checksum bit_count cast ceiling cert_id certencoded certprivatekey
    certproperty changetable char charindex checksum checksum_agg choose coalesce col_length col_name collationproperty columnproperty columns_updated
    compress concat concat_ws connectionproperty contains containstable context_info convert cos cot count count_big crypt_gen_random cume_dist
    current_date current_request_id current_timezone current_timezone_id current_transaction_id cursor_status database_principal_id databaseproperty
    databasepropertyex datalength date_bucket dateadd datediff datediff_big datefromparts datename datepart datetime2fromparts datetimefromparts
    datetimeoffsetfromparts datetrunc day db_id db_name decompress decryptbyasymkey decryptbycert decryptbykey decryptbypassphrase degrees dense_rank
    difference edge_id_from_parts edit_distance edit_distance_similarity encryptbyasymkey encryptbycert encryptbykey encryptbypassphrase eomonth
    error_line error_message error_number error_procedure error_severity error_state exists exp file_id file_idex file_name filegroup_id
    filegroup_name filegroupproperty fileproperty first_value floor format formatmessage freetext freetexttable fulltextcatalogproperty
    fulltextserviceproperty generate_series get_bit get_filestream_transaction_context getansinull getdate getutcdate graph_id_from_edge_id
    graph_id_from_node_id greatest grouping grouping_id has_dbaccess has_perms_by_name hashbytes host_id host_name ident_current ident_incr ident_seed
    identity iif index_col indexkey_property indexproperty is_member is_objectsigned is_rolemember is_srvrolemember isdate isjson isnull isnumeric
    jaro_winkler_distance jaro_winkler_similarity json_array json_arrayagg json_contains json_modify json_object json_objectagg json_path_exists
    json_query json_value key_guid key_id key_name lag last_value lead least left left_shift len log log10 loginproperty lower ltrim max min
    min_active_rowversion month nchar newid newsequentialid node_id_from_parts ntile nullif object_definition object_id object_id_from_edge_id
    object_id_from_node_id object_name object_schema_name objectproperty objectpropertyex opendatasource openjson openquery openrowset openxml
    original_db_name original_login parse parsename patindex percent_rank percentile_cont percentile_disc permissions pi power predict product
    publishingservername pwdcompare pwdencrypt quotename radians rand rank regexp_count regexp_instr regexp_like regexp_matches regexp_replace
    regexp_split_to_table regexp_substr replace replicate reverse right right_shift round row_number rowcount_big rtrim schema_id schema_name
    scope_identity semantickeyphrasetable semanticsimilaritydetailstable semanticsimilaritytable serverproperty session_context sessionproperty
    set_bit sign signbyasymkey signbycert sin smalldatetimefromparts soundex space sql_variant_property sqrt square stats_date stdev stdevp str
    string_agg string_escape string_split stuff substring sum suser_id suser_name suser_sid suser_sname switchoffset symkeyproperty sysdatetime
    sysdatetimeoffset system_user sysutcdatetime tan tertiary_weights textptr textvalid timefromparts todatetimeoffset translate trigger_nestlevel
    trim try_cast try_convert try_parse type_id type_name typeproperty unicode unistr update upper user_id user_name var varp vector_distance
    vector_norm vector_normalize vectorproperty verifysignedbyasymkey verifysignedbycert xact_state year
`)
