/**
 * WIS-4 (#2366): the functions that a question to a warehouse may use, for each kind of SQL. Every other one is refused, whatever it does: a
 * warehouse has functions that change something, wait, call an address, read a file or take a statement as a text, and a company writes more of
 * its own. So a new one of a vendor is refused until somebody looked at it and wrote it down here.
 *
 * From the vendors' own lists, read on 31 December 2026:
 * https://www.postgresql.org/docs/18/functions.html · https://docs.snowflake.com/en/sql-reference/functions-all
 * https://cloud.google.com/bigquery/docs/reference/standard-sql/functions-all · https://docs.databricks.com/aws/en/sql/language-manual/sql-ref-functions-builtin-alpha
 * https://docs.aws.amazon.com/redshift/latest/dg/c_SQL_functions.html · https://learn.microsoft.com/en-us/sql/t-sql/functions/functions
 * and on 1 January 2027: https://duckdb.org/docs/stable/sql/functions/overview
 */
import { ofApps, type SystemKind } from './systems.ts'

const words = (...lists: string[]): string[] => lists.flatMap((list) => list.trim().split(/\s+/))

/** What every one of them has, in one way of writing or another. */
const EVERYWHERE = words(`
  count sum avg min max stddev stddev_pop stddev_samp variance var_pop var_samp covar_pop covar_samp corr
  row_number rank dense_rank percent_rank cume_dist ntile lag lead first_value last_value nth_value grouping grouping_id
  percentile_cont percentile_disc any_value
  abs ceil ceiling floor round sign sqrt cbrt exp ln log log10 log2 power pow mod pi sin cos tan cot asin acos atan atan2 sinh cosh tanh degrees radians greatest least trunc truncate
  coalesce nullif
  lower upper trim ltrim rtrim btrim length char_length character_length octet_length bit_length substring substr left right concat concat_ws replace reverse repeat lpad rpad position translate ascii chr char initcap
  current_date current_time current_timestamp localtime localtimestamp now extract date_part date_trunc
`)

const POSTGRES = words(`
  array row rollup cube
  mode regr_avgx regr_avgy regr_count regr_intercept regr_r2 regr_slope regr_sxx regr_sxy regr_syy bool_and bool_or every bit_and bit_or bit_xor string_agg array_agg
  json_agg json_agg_strict jsonb_agg jsonb_agg_strict json_object_agg jsonb_object_agg range_agg range_intersect_agg
  div gcd lcm factorial width_bucket scale min_scale trim_scale numeric_inc acosd asind atand atan2d cosd cotd sind tand asinh acosh atanh erf erfc random_normal isfinite
  starts_with strpos split_part string_to_array array_to_string string_to_table regexp_count regexp_instr regexp_like regexp_match regexp_matches regexp_replace regexp_split_to_array regexp_split_to_table regexp_substr
  format quote_literal quote_ident quote_nullable md5 sha224 sha256 sha384 sha512 encode decode convert_from to_hex to_bin to_oct unistr normalize unaccent similarity levenshtein casefold overlay
  to_char to_date to_number to_timestamp age date_bin date_add date_subtract make_date make_interval make_time make_timestamp make_timestamptz justify_days justify_hours justify_interval clock_timestamp statement_timestamp transaction_timestamp timezone
  array_append array_cat array_dims array_fill array_length array_lower array_ndims array_position array_positions array_prepend array_remove array_replace array_sample array_shuffle array_sort array_reverse array_upper cardinality trim_array unnest
  num_nulls num_nonnulls
  to_json to_jsonb array_to_json row_to_json json_build_array jsonb_build_array json_build_object jsonb_build_object json_object jsonb_object json_array_length jsonb_array_length json_extract_path jsonb_extract_path json_extract_path_text jsonb_extract_path_text
  json_typeof jsonb_typeof json_strip_nulls jsonb_strip_nulls jsonb_set jsonb_set_lax jsonb_insert jsonb_pretty jsonb_path_exists jsonb_path_match jsonb_path_query_array jsonb_path_query_first json_array_elements jsonb_array_elements json_array_elements_text jsonb_array_elements_text
  json_each jsonb_each json_each_text jsonb_each_text json_object_keys jsonb_object_keys json_exists json_value json_query json_scalar json_serialize
  isempty lower_inc upper_inc lower_inf upper_inf range_merge daterange int4range int8range numrange tsrange tstzrange multirange
  to_tsvector to_tsquery plainto_tsquery phraseto_tsquery websearch_to_tsquery ts_rank ts_rank_cd ts_headline numnode querytree setweight strip
  host masklen netmask network family text uuid_extract_timestamp uuid_extract_version
  st_x st_y st_distance st_dwithin st_within st_contains st_intersects st_area st_length st_centroid st_buffer st_astext st_asgeojson st_geomfromtext st_geogfromtext st_makepoint st_setsrid st_transform st_point st_union st_collect st_envelope
  generate_series
`)

const REDSHIFT = words(`
  rollup cube
  median mode listagg approx_percentile approximate_percentile_disc bool_and bool_or bit_and bit_or ratio_to_report
  nvl nvl2 decode isnull zeroifnull
  dlog1 dlog10 dexp dsqrt dpi checksum func_sha1 fnv_hash farmhash64 murmur3_32_hash md5 sha sha1 sha2 strtol to_hex crc32
  charindex strpos split_part len bttext_pattern_cmp quote_ident quote_literal regexp_count regexp_instr regexp_replace regexp_substr replicate soundex difference bpcharcmp octetindex collate textlen from_hex from_varbyte
  add_months convert_timezone date_cmp date_cmp_timestamp date_part_year dateadd datediff dateadd datepart getdate interval_cmp last_day months_between next_day sysdate timeofday timezone to_timestamp to_char to_date to_number age datename trunc to_timestamptz
  json_array_length json_extract_array_element_text json_extract_path_text is_valid_json is_valid_json_array json_parse can_json_parse json_serialize json_size json_typeof
  array array_concat array_flatten get_array_length split_to_array subarray is_array is_object is_scalar is_varchar is_boolean is_bigint is_decimal is_float is_integer is_smallint is_char object object_transform get_number_attributes lower_attribute_names upper_attribute_names
  hll hll_create_sketch hll_cardinality hll_combine
  st_x st_y st_distance st_dwithin st_within st_contains st_intersects st_area st_length st_centroid st_astext st_asgeojson st_geomfromtext st_makepoint st_setsrid st_point st_distancesphere
  generate_series
`)

const SNOWFLAKE = words(`
  median mode listagg count_if approx_count_distinct approx_percentile approx_top_k hll kurtosis skew array_agg array_union_agg array_unique_agg object_agg booland_agg boolor_agg boolxor_agg bitand_agg bitor_agg bitxor_agg max_by min_by ratio_to_report
  conditional_change_event conditional_true_event width_bucket hash hash_agg any_value regr_avgx regr_avgy regr_count regr_intercept regr_r2 regr_slope regr_sxx regr_sxy regr_syy minhash approximate_similarity
  iff nvl nvl2 decode ifnull zeroifnull nullifzero equal_null booland boolor boolxor boolnot div0 div0null is_null_value case_when
  square factorial haversine bitand bitor bitxor bitnot bitshiftleft bitshiftright asinh acosh atanh uniform
  charindex contains startswith endswith split split_part strtok strtok_to_array regexp_count regexp_instr regexp_like regexp_replace regexp_substr regexp_substr_all rlike like ilike editdistance jarowinkler_similarity soundex space insert unicode collate collation
  md5 md5_hex md5_number_lower64 md5_number_upper64 sha1 sha1_hex sha2 sha2_hex base64_encode base64_decode_string hex_encode hex_decode_string try_base64_decode_string try_hex_decode_string parse_url parse_ip len rtrimmed_length
  dateadd datediff date_from_parts datefromparts time_from_parts timefromparts timestamp_from_parts timestamp_ntz_from_parts timestamp_ltz_from_parts timestamp_tz_from_parts timeadd timediff timestampadd timestampdiff time_slice year yearofweek yearofweekiso day dayofmonth dayofweek
  dayofweekiso dayofyear week weekofyear weekiso month quarter hour minute second dayname monthname last_day next_day previous_day months_between add_months convert_timezone getdate sysdate systimestamp to_date to_time to_timestamp to_timestamp_ntz to_timestamp_ltz to_timestamp_tz date
  time timestamp try_to_date try_to_time try_to_timestamp try_to_timestamp_ntz try_to_timestamp_ltz try_to_timestamp_tz
  to_char to_varchar to_number to_numeric to_decimal to_double to_boolean to_binary try_to_number try_to_numeric try_to_decimal try_to_double try_to_boolean try_to_binary
  parse_json try_parse_json to_json to_variant to_array to_object object_construct object_construct_keep_null object_keys object_delete object_insert object_pick array_construct array_construct_compact array_append array_cat array_compact array_contains array_distinct
  array_except array_flatten array_insert array_intersection array_max array_min array_position array_prepend array_remove array_remove_at array_size array_slice array_sort array_to_string arrays_overlap arrays_to_object array_generate_range arrays_zip filter transform reduce
  get get_ignore_case get_path check_json typeof is_array is_binary is_boolean is_char is_varchar is_date is_date_value is_decimal is_double is_real is_integer is_null_value is_object is_time is_timestamp_ltz is_timestamp_ntz is_timestamp_tz as_array as_boolean as_char as_varchar
  as_date as_decimal as_number as_double as_real as_integer as_object as_time as_timestamp_ltz as_timestamp_ntz as_timestamp_tz strip_null_value json_extract_path_text
  st_x st_y st_distance st_dwithin st_within st_contains st_intersects st_area st_length st_centroid st_aswkt st_astext st_asgeojson st_makepoint st_point to_geography to_geometry h3_latlng_to_cell
  seq1 seq2 seq4 seq8 flatten split_to_table strtok_split_to_table generator
`)

const BIGQUERY = words(`
  week
  approx_count_distinct approx_quantiles approx_top_count approx_top_sum array_agg array_concat_agg countif logical_and logical_or string_agg bit_and bit_or bit_xor max_by min_by
  if ifnull zeroifnull nullifzero
  safe_divide safe_multiply safe_add safe_subtract safe_negate div ieee_divide is_inf is_nan range_bucket cosine_distance euclidean_distance sec csc sech csch coth asinh acosh atanh
  contains_substr starts_with ends_with instr split strpos regexp_contains regexp_extract regexp_extract_all regexp_instr regexp_replace regexp_substr format to_base32 to_base64 to_hex from_base32 from_base64 from_hex code_points_to_string to_code_points normalize normalize_and_casefold
  unicode soundex edit_distance safe_convert_bytes_to_string byte_length md5 sha1 sha256 sha512 farm_fingerprint collate search
  date datetime time timestamp date_add date_sub date_diff date_from_unix_date unix_date last_day format_date parse_date datetime_add datetime_sub datetime_diff datetime_trunc format_datetime parse_datetime current_datetime time_add time_sub time_diff time_trunc format_time parse_time
  timestamp_add timestamp_sub timestamp_diff timestamp_trunc timestamp_seconds timestamp_millis timestamp_micros unix_seconds unix_millis unix_micros format_timestamp parse_timestamp string date_bucket datetime_bucket timestamp_bucket make_interval justify_days justify_hours justify_interval
  generate_array generate_date_array generate_timestamp_array array array_concat array_length array_reverse array_to_string array_first array_last array_slice array_sum array_avg array_min array_max array_includes array_is_distinct offset ordinal safe_offset safe_ordinal
  json_value json_value_array json_query json_query_array json_extract json_extract_scalar json_extract_array json_extract_string_array parse_json to_json to_json_string json_type json_keys json_array json_object json_strip_nulls lax_bool lax_float64 lax_int64 lax_string bool int64 float64
  struct unnest generate_range_array range range_contains range_start range_end range_overlaps
  st_geogpoint st_distance st_dwithin st_within st_contains st_intersects st_area st_length st_centroid st_astext st_asgeojson st_geogfromtext st_geogfromgeojson st_x st_y st_union st_union_agg st_buffer st_geohash
  net.host net.reg_domain net.public_suffix net.ip_from_string net.ip_to_string net.ip_trunc net.safe_ip_from_string net.ip_net_mask net.ipv4_from_int64 net.ipv4_to_int64 hll_count.init hll_count.merge hll_count.merge_partial hll_count.extract
`)

const DATABRICKS = words(`
  approx_count_distinct approx_percentile approx_top_k percentile percentile_approx median mode count_if collect_list collect_set array_agg listagg string_agg first last bool_and bool_or every some bit_and bit_or bit_xor max_by min_by kurtosis skewness mean std regr_avgx regr_avgy regr_count
  regr_intercept regr_r2 regr_slope regr_sxx regr_sxy regr_syy histogram_numeric hll_sketch_agg hll_sketch_estimate hll_union_agg try_sum try_avg
  if iff ifnull nvl nvl2 decode isnull isnotnull equal_null nullifzero zeroifnull isnan nanvl
  bround bin cbrt conv div expm1 log1p factorial hex unhex hypot negative positive pmod rint shiftleft shiftright shiftrightunsigned signum try_add try_subtract try_multiply try_divide try_mod width_bucket sec csc asinh acosh atanh e bitand bitor bitxor bit_count bit_get getbit
  base64 unbase64 charindex contains startswith endswith elt encode decode find_in_set format_number format_string printf instr lcase ucase len levenshtein locate luhn_check mask overlay parse_url regexp regexp_like regexp_count regexp_extract regexp_extract_all regexp_instr regexp_replace
  regexp_substr rlike like ilike sentences soundex space split split_part substring_index to_char to_varchar to_number try_to_number url_decode url_encode md5 sha sha1 sha2 crc32 hash xxhash64 collate str_to_map
  add_months convert_timezone curdate current_timezone date date_add date_diff date_format date_from_unix_date date_sub dateadd datediff datepart day dayname dayofmonth dayofweek dayofyear from_unixtime from_utc_timestamp hour last_day make_date make_dt_interval make_interval make_timestamp
  make_ym_interval minute month monthname months_between next_day quarter second sequence timediff timestamp timestamp_micros timestamp_millis timestamp_seconds timestampadd timestampdiff to_date to_timestamp to_unix_timestamp to_utc_timestamp try_to_timestamp try_to_date unix_date unix_micros
  unix_millis unix_seconds unix_timestamp weekday weekofyear window year getdate
  array array_append array_compact array_contains array_distinct array_except array_insert array_intersect array_join array_max array_min array_position array_prepend array_remove array_repeat array_size array_sort array_union arrays_overlap arrays_zip cardinality element_at try_element_at
  exists filter flatten forall get aggregate reduce shuffle size slice sort_array transform zip_with
  map map_concat map_contains_key map_entries map_filter map_from_arrays map_from_entries map_keys map_values map_zip_with transform_keys transform_values named_struct struct
  from_json from_csv get_json_object json_array_length json_object_keys schema_of_json to_json to_csv parse_json try_parse_json variant_get try_variant_get is_variant_null schema_of_variant to_variant_object typeof
  bigint binary boolean decimal double float int smallint string tinyint
  st_x st_y st_distance st_dwithin st_within st_contains st_intersects st_area st_length st_centroid st_astext st_asgeojson st_geogfromtext st_geomfromtext st_point h3_longlatash3
  explode explode_outer posexplode posexplode_outer inline inline_outer stack json_tuple range variant_explode variant_explode_outer
`)

const SQLSERVER = words(`
  rollup cube
  count_big stdev stdevp var varp string_agg approx_count_distinct approx_percentile_cont approx_percentile_disc checksum_agg json_arrayagg json_objectagg
  isnull iif choose square log cot rand
  charindex patindex len datalength stuff space str replicate quotename nchar unicode string_escape string_split format soundex difference regexp_like regexp_replace regexp_substr regexp_instr regexp_count edit_distance edit_distance_similarity jaro_winkler_distance
  dateadd datediff datediff_big datename datepart datetrunc date_bucket day month year eomonth datefromparts datetimefromparts datetime2fromparts datetimeoffsetfromparts smalldatetimefromparts timefromparts getdate getutcdate sysdatetime sysutcdatetime sysdatetimeoffset switchoffset
  todatetimeoffset isdate current_timezone
  convert try_convert try_cast parse try_parse isnumeric hashbytes checksum binary_checksum
  isjson json_value json_query json_modify json_object json_array json_path_exists openjson
  bit_count get_bit left_shift right_shift generate_series
`)

/**
 * What the closed engine knows that puts the answers of Salesforce, SAP, ServiceNow and Dynamics together (ACR-8). It reaches no file, no address and no setting, whatever is called. `quotient` is
 * our own (packages/data-across/src/join/quotient.ts): what the product writes divides with it, because the engine itself keeps only 15 digits.
 */
const DUCKDB = words(`
  rollup cube quotient
  approx_count_distinct approx_quantile arbitrary arg_max arg_min max_by min_by array_agg list string_agg listagg group_concat bit_and bit_or bit_xor bool_and bool_or count_if countif count_star entropy favg fsum first last geomean geometric_mean histogram kurtosis mad mean median mode
  product quantile quantile_cont quantile_disc regr_avgx regr_avgy regr_count regr_intercept regr_r2 regr_slope regr_sxx regr_sxy regr_syy sem skewness wavg weighted_avg
  if ifnull acosh asinh atanh even factorial fdiv fmod gcd lcm isfinite isinf isnan lgamma gamma round_even signbit divide bit_count
  array_to_string ascii bar base64 to_base64 from_base64 from_hex to_hex hex unhex bin chr contains damerau_levenshtein ends_with starts_with prefix suffix format formatreadablesize hamming hash instr jaccard jaro_similarity jaro_winkler_similarity lcase ucase len left_grapheme
  length_grapheme levenshtein md5 nfc_normalize ord overlay printf regexp_escape regexp_extract regexp_extract_all regexp_full_match regexp_matches regexp_replace regexp_split_to_array right_grapheme sha1 sha256 split split_part str_split str_split_regex string_split
  string_split_regex string_to_array strip_accents strlen strpos substring_grapheme unicode url_decode url_encode encode decode
  ago century date_add date_diff date_sub datediff datepart datesub datetrunc day dayname dayofmonth dayofweek dayofyear days_in_month decade epoch epoch_ms epoch_us era hour isodow isoyear julian last_day make_date make_time make_timestamp make_timestamptz microsecond millisecond minute month
  monthname quarter second strftime strptime try_strptime time_bucket timezone timezone_hour timezone_minute to_timestamp to_seconds to_minutes to_hours to_days to_weeks to_months to_quarters to_years to_milliseconds to_microseconds today week weekday weekofyear year yearweek
  array_length array_contains array_distinct array_position array_sort array_slice cardinality flatten list_contains list_distinct list_sort list_reverse_sort list_sum list_avg list_min list_max list_count list_concat list_has_any list_has_all list_value list_zip list_slice list_position
  generate_series range unnest
`)

/** Those that give rows and stand where a table does. They are in the lists above too. */
const GIVE_ROWS: Readonly<Record<SystemKind, readonly string[]>> = {
  postgresql: words('generate_series unnest string_to_table regexp_split_to_table regexp_matches json_array_elements jsonb_array_elements json_array_elements_text jsonb_array_elements_text json_each jsonb_each json_each_text jsonb_each_text json_object_keys jsonb_object_keys'),
  redshift: ['generate_series'],
  snowflake: words('flatten split_to_table strtok_split_to_table generator'),
  bigquery: ['unnest'],
  databricks: words('explode explode_outer posexplode posexplode_outer inline inline_outer stack json_tuple range variant_explode variant_explode_outer'),
  sqlserver: words('openjson string_split generate_series'),
  ...ofApps(words('generate_series range unnest')),
}

const OWN: Readonly<Record<SystemKind, readonly string[]>> = { postgresql: POSTGRES, redshift: REDSHIFT, snowflake: SNOWFLAKE, bigquery: BIGQUERY, databricks: DATABRICKS, sqlserver: SQLSERVER, ...ofApps(DUCKDB) }
const allowed = new Map<SystemKind, ReadonlySet<string>>()
const givingRows = new Map<SystemKind, ReadonlySet<string>>()

const setOf = (from: Map<SystemKind, ReadonlySet<string>>, system: SystemKind, names: () => readonly string[]): ReadonlySet<string> => from.get(system) ?? from.set(system, new Set(names())).get(system)!

/** `name`: in small letters, with its parts between points. */
export function mayCall(system: SystemKind, name: string): boolean {
  // BigQuery: the same function, which gives nothing where it would fail
  const plain = system === 'bigquery' && name.startsWith('safe.') ? name.slice('safe.'.length) : name
  return setOf(allowed, system, () => [...EVERYWHERE, ...OWN[system]]).has(plain)
}
export const givesRows = (system: SystemKind, name: string): boolean => setOf(givingRows, system, () => GIVE_ROWS[system]).has(name)

/** Names that are a call without brackets, and that tell something about the account of the connection. */
const CALLS = words('current_user session_user system_user current_role current_catalog current_schema current_database current_warehouse current_account current_namespace')
export const isCall = (system: SystemKind, name: string): boolean => CALLS.includes(name) || (name === 'user' && ['postgresql', 'redshift', 'sqlserver'].includes(system))
