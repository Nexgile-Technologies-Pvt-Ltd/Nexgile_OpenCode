/**
 * The kinds of values that the databases have of their own, as the databases themselves answer it (`cast(a as …)` and the column of a table, asked of MySQL
 * 8.4, MariaDB 11.8, Oracle 23.26 and SQL Server 2022). Kinds that a person makes are names, which nobody knows here: MySQL and MariaDB have none, and the
 * others take them everywhere.
 */
import type { SqlDatabase } from './words.ts'

const words = (text: string): ReadonlySet<string> => new Set(text.trim().split(/\s+/))

const COLUMNS_OF_BOTH = `
  bit bool boolean tinyint smallint mediumint middleint int integer bigint int1 int2 int3 int4 int8 float float4 float8 double real decimal dec numeric fixed char character nchar varchar varcharacter nvarchar binary varbinary blob tinyblob
  mediumblob longblob text tinytext mediumtext longtext long date datetime timestamp time year json enum set geometry point linestring polygon multipoint multilinestring multipolygon geometrycollection national vector serial
`
/** Of a CAST. Null: every name may be one. */
export const CAST_KINDS: Readonly<Record<SqlDatabase, ReadonlySet<string> | null>> = {
  postgres: null,
  sqlserver: null,
  mysql: words('signed unsigned binary char character nchar national date datetime time decimal dec json float float4 float8 double real year point linestring polygon multipoint multilinestring multipolygon geometrycollection geomcollection vector'),
  mariadb: words(`
    signed unsigned binary char character nchar varchar varcharacter date datetime time decimal dec float float4 float8 double int integer int4 interval geometry point linestring polygon multipoint multilinestring multipolygon
    geometrycollection vector uuid inet4 inet6
  `),
  oracle: null,
}
/** Of the column of a table. */
export const COLUMN_KINDS: Readonly<Record<SqlDatabase, ReadonlySet<string> | null>> = {
  postgres: null,
  sqlserver: null,
  mysql: words(`${COLUMNS_OF_BOTH} geomcollection`),
  mariadb: words(`${COLUMNS_OF_BOTH} uuid inet4 inet6`),
  oracle: null,
}
/** Kinds of other databases that a model writes for these two, where a name of its own could stand too. */
export const NO_KINDS: Readonly<Partial<Record<SqlDatabase, ReadonlySet<string>>>> = {
  sqlserver: words(`
    boolean bool string number clob nclob blob bytea uuid serial bigserial varchar2 nvarchar2 longtext mediumtext tinytext longblob mediumblob jsonb int2 int4 int8 int64 float4 float8 float64 timestamptz signed unsigned mediumint year xmltype interval enum
  `),
  oracle: words(`
    text ntext tinytext mediumtext longtext string bigint tinyint mediumint int2 int4 int8 int64 float4 float8 float64 bit datetime datetime2 smalldatetime datetimeoffset timestamptz money smallmoney uuid uniqueidentifier serial bigserial
    varbinary binary bytea longblob mediumblob nvarchar jsonb enum unsigned signed year
  `),
}
/** What has no length of its own there. */
export const NEEDS_LENGTH: Readonly<Record<SqlDatabase, ReadonlySet<string>>> = {
  postgres: new Set(),
  sqlserver: new Set(),
  mysql: words('varchar varcharacter nvarchar varbinary enum set'),
  mariadb: words('varchar varcharacter nvarchar varbinary enum set'),
  oracle: words('varchar varchar2 nvarchar2 raw'),
}
/** What MySQL gives a length that nobody uses, as in `int(11)`, and what has none in the others. */
export const NO_LENGTH: Readonly<Partial<Record<SqlDatabase, ReadonlySet<string>>>> = {
  postgres: words('int integer smallint bigint real boolean date text'),
  sqlserver: words('int integer bigint smallint tinyint bit date datetime smalldatetime money smallmoney real uniqueidentifier text ntext image'),
  oracle: words('int integer smallint real date clob blob boolean'),
}
/** Kinds of PostgreSQL behind which only numbers stand in brackets. */
export const LENGTH_IS_NUMBER = words('varchar char character bpchar bit varbit numeric decimal dec float time timestamp timetz timestamptz interval nchar')

/** What the kind of another database is called here. */
export const INSTEAD_OF_KIND: Readonly<Record<SqlDatabase, Readonly<Record<string, string>>>> = {
  postgres: {},
  sqlserver: {
    boolean: 'bit', bool: 'bit', string: 'nvarchar(max)', number: 'decimal(18, 2)', clob: 'nvarchar(max)', nclob: 'nvarchar(max)', longtext: 'nvarchar(max)', mediumtext: 'nvarchar(max)', blob: 'varbinary(max)', bytea: 'varbinary(max)',
    uuid: 'uniqueidentifier', serial: 'int IDENTITY(1, 1)', varchar2: 'varchar(100)', nvarchar2: 'nvarchar(100)', jsonb: 'nvarchar(max)', int4: 'int', int8: 'bigint', int64: 'bigint', float8: 'float', float64: 'float', timestamptz: 'datetimeoffset',
    double: 'float', signed: 'bigint', unsigned: 'bigint', mediumint: 'int', year: 'smallint', xmltype: 'xml',
  },
  mysql: {
    varchar: 'CHAR(100)', nvarchar: 'CHAR(100)', varchar2: 'VARCHAR(100)', text: 'CHAR', string: 'CHAR', int: 'SIGNED', integer: 'SIGNED', bigint: 'SIGNED', smallint: 'SIGNED', tinyint: 'SIGNED', int4: 'SIGNED', int8: 'SIGNED', int64: 'SIGNED',
    numeric: 'DECIMAL(10, 2)', number: 'DECIMAL(10, 2)', money: 'DECIMAL(19, 4)', float64: 'DOUBLE', timestamp: 'DATETIME', timestamptz: 'DATETIME', datetime2: 'DATETIME(6)', uuid: 'CHAR(36)', uniqueidentifier: 'CHAR(36)', jsonb: 'JSON',
    blob: 'BINARY', bytea: 'BINARY', clob: 'LONGTEXT', bigserial: 'BIGINT AUTO_INCREMENT', xml: 'LONGTEXT',
  },
  mariadb: {
    nvarchar: 'VARCHAR(100)', varchar2: 'VARCHAR(100)', text: 'CHAR', string: 'CHAR', bigint: 'SIGNED', smallint: 'SIGNED', tinyint: 'SIGNED', int8: 'SIGNED', int64: 'SIGNED', numeric: 'DECIMAL(10, 2)', number: 'DECIMAL(10, 2)', money: 'DECIMAL(19, 4)',
    real: 'DOUBLE', float64: 'DOUBLE', timestamp: 'DATETIME', timestamptz: 'DATETIME', datetime2: 'DATETIME(6)', uniqueidentifier: 'UUID', jsonb: 'LONGTEXT', json: 'CHAR', blob: 'BINARY', bytea: 'BINARY', clob: 'LONGTEXT', bigserial: 'BIGINT AUTO_INCREMENT',
    xml: 'LONGTEXT',
  },
  oracle: {
    text: 'CLOB, or VARCHAR2(4000)', ntext: 'NCLOB', tinytext: 'VARCHAR2(255)', mediumtext: 'CLOB', longtext: 'CLOB', string: 'VARCHAR2(4000)', bigint: 'NUMBER(19)', tinyint: 'NUMBER(3)', mediumint: 'NUMBER(7)', int2: 'NUMBER(5)', int4: 'NUMBER(10)',
    int8: 'NUMBER(19)', int64: 'NUMBER(19)', float4: 'BINARY_FLOAT', float8: 'BINARY_DOUBLE', float64: 'BINARY_DOUBLE', bit: 'NUMBER(1)', datetime: 'DATE, or TIMESTAMP', datetime2: 'TIMESTAMP', smalldatetime: 'DATE',
    datetimeoffset: 'TIMESTAMP WITH TIME ZONE', timestamptz: 'TIMESTAMP WITH TIME ZONE', money: 'NUMBER(19, 4)', smallmoney: 'NUMBER(10, 4)', uuid: 'RAW(16)', uniqueidentifier: 'RAW(16)', serial: 'NUMBER GENERATED ALWAYS AS IDENTITY',
    bigserial: 'NUMBER GENERATED ALWAYS AS IDENTITY', varbinary: 'RAW(2000)', binary: 'RAW(2000)', bytea: 'BLOB', longblob: 'BLOB', mediumblob: 'BLOB', nvarchar: 'NVARCHAR2(100)', jsonb: 'JSON', enum: 'VARCHAR2(20) with a CHECK',
    unsigned: 'NUMBER(10)', signed: 'NUMBER(10)', year: 'NUMBER(4)', double: 'BINARY_DOUBLE, or DOUBLE PRECISION',
  },
}
