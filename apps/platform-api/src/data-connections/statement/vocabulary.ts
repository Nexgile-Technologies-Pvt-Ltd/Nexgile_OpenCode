/**
 * WIS-4 (#2366): the parts of SQL that a question may have, by the names that the parser gives them (`@guanmingchiu/sqlparser-ts`, a build of Apache
 * DataFusion's `sqlparser`). Everything that does not stand here is refused, so a part that a new version of the parser knows is refused until
 * somebody looked at it.
 */
const words = (list: string): ReadonlySet<string> => new Set(list.trim().split(/\s+/))

/** What a part can be. */
export const VARIANTS = words(`
  Query Select SetOperation Values Unnest
  UnnamedExpr ExprWithAlias ExprWithAliases Wildcard QualifiedWildcard ObjectName Expr Single Multiple Except Exclude
  Table Derived TableFunction Function UNNEST NestedJoin Pivot Unpivot MatchRecognize OpenJsonTable
  Join Inner Left LeftOuter Right RightOuter FullOuter CrossJoin CrossApply OuterApply LeftSemi LeftAnti RightSemi RightAnti Semi Anti AsOf On Using Natural None
  Identifier CompoundIdentifier CompoundFieldAccess Dot Subscript Index Slice Bracket JsonAccess Symbol
  Value Number Boolean Null SingleQuotedString TypedString Interval Constant
  UnaryOp BinaryOp Nested Tuple Array Struct Named Dictionary Map Lambda One Many
  IsNull IsNotNull IsTrue IsNotTrue IsFalse IsNotFalse IsUnknown IsNotUnknown IsDistinctFrom IsNotDistinctFrom IsJson IsNormalized
  Between In InList InSubquery InUnnest Like ILike SimilarTo RLike AnyOp AllOp Exists Subquery Case
  Cast Convert AtTimeZone Extract Ceil Floor Position Substring Trim Overlay Collate DateTimeField Custom Prior
  List Unnamed ExprNamed IgnoreOrRespectNulls OrderBy Limit OnOverflow Having Separator Error Truncate
  WindowSpec NamedWindow Preceding Following
  Expressions All GroupingSets Cube Rollup
  LimitOffset OffsetCommaLimit Any Column
  VersionAsOf TimestampAsOf ForSystemTimeAsOf AfterTableAlias BeforeTableAlias
  StartWith ConnectBy
  Concat Group Alternation Repetition Permute
  Word
`)

/** The names of what a part holds. */
export const FIELDS = words(`
  access_chain additional_elements after_match_skip aggregate_functions alias aliases any arg args array_exprs as_json as_keyword at body case_token charset clauses closing_paren_token closing_token cluster_by collation column column_name columns compare_op condition
  conditions connect_by connect_token constraint content cte_tables data_type default_on_null definition distinct distribute_by duplicate_treatment elem else_result end end_bound end_token escape_char exclude explicit explicit_row expr fetch field field_name field_type
  fields filter first_element flavor fractional_seconds_precision from group_by having high ident in index items join_operator joins json_expr key keyword kind last_field lateral lateral_views leading_field leading_precision left limit limit_clause line list low
  lower_bound match_condition materialized measures modifier name named named_window negated nocycle null_inclusion null_treatment nulls_first offset op opening_token operand operator opt_alias opt_except opt_exclude opt_ilike opt_rename opt_replace options order_by over
  overlay_for overlay_from overlay_what parenthesized partition_by path pattern percent projection qualify quantity query quote_style quoted recursive regexp relation relationships result right root rows rows_per_match sample seed select_token selection separator
  set_quantifier shorthand sort sort_by special start start_bound start_token stride styles subquery substring_for substring_from symbol symbols syntax table table_with_joins target target_before_value time_zone timestamp token top top_before_distinct trim_characters
  trim_what trim_where type unique_keys unit units upper_bound value value_column value_keyword value_source values version wildcard_token window_before_qualify window_frame window_name with with_hints with_offset with_offset_alias with_ordinality with_ties with_token
  within_group array_expr params except first_elements excluded lambda ordinality lateral_view lateral_view_name lateral_col_alias outer element filler with_count
  into locks for_clause settings format_clause pipe_operators prewhere optimizer_hints index_directives interpolate with_fill limit_by json_path partitions parameters uses_odbc_syntax inheritance global select_modifiers value_table_mode format is_some is_try bucket tag span
  low high
`)

/** Parts that have to be empty. Those that change or lock something have words of their own. */
export const EMPTY: Readonly<Record<string, 'writes' | 'unknown_part'>> = {
  into: 'writes', locks: 'writes', for_clause: 'unknown_part', settings: 'unknown_part', format_clause: 'unknown_part', format: 'unknown_part', pipe_operators: 'unknown_part', prewhere: 'unknown_part', optimizer_hints: 'unknown_part', index_directives: 'unknown_part', interpolate: 'unknown_part', with_fill: 'unknown_part',
  limit_by: 'unknown_part', json_path: 'unknown_part', partitions: 'unknown_part', parameters: 'unknown_part', uses_odbc_syntax: 'unknown_part', inheritance: 'unknown_part', global: 'unknown_part', select_modifiers: 'unknown_part', bucket: 'unknown_part',
}

/** A text, in each way of writing it. */
export const TEXTS = words('SingleQuotedString DoubleQuotedString EscapedStringLiteral UnicodeStringLiteral DollarQuotedString NationalStringLiteral SingleQuotedRawStringLiteral DoubleQuotedRawStringLiteral TripleSingleQuotedString TripleDoubleQuotedString TripleSingleQuotedRawStringLiteral TripleDoubleQuotedRawStringLiteral')

/** The first word of a statement that changes something, for the sentence that says no. */
export const STATEMENTS: Readonly<Record<string, string>> = { Insert: 'INSERT', Update: 'UPDATE', Delete: 'DELETE', Merge: 'MERGE', Truncate: 'TRUNCATE', Copy: 'COPY', Unload: 'UNLOAD', Drop: 'DROP', Call: 'CALL', Execute: 'EXECUTE' }

/** The types that a value can be turned into. One that somebody made in the warehouse can have a function of its own behind it. */
export const TYPES = words(`
  Int Integer BigInt SmallInt TinyInt Int2 Int4 Int8 Int64 Numeric BigNumeric Decimal Dec Real Float Float4 Float8 Float64 Double DoublePrecision None PrecisionAndScale Precision Bool Boolean Bit
  Text String Varchar Nvarchar Char Character CharacterVarying CharVarying IntegerLength Max length unit Characters Octets Binary Varbinary Bytes Bytea Uuid JSON JSONB
  Date Time Timestamp TimestampNtz Datetime Tz WithTimeZone WithoutTimeZone Interval fields precision
  Array SquareBracket AngleBracket AngleBrackets Parenthesis Parentheses Map Struct field_name field_type options Custom TsVector TsQuery
`)
export const NAMED_TYPES = words(`
  number long short byte bpchar nchar ntext money smallmoney name citext inet cidr macaddr xml point jsonpath timestamp_ltz timestamp_tz datetime2 smalldatetime datetimeoffset uniqueidentifier variant object super varbyte
  geography geometry hllsketch vector hierarchyid sysname
`)
