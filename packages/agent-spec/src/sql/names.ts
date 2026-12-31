export const SQL_DATABASES = ['postgres', 'sqlserver', 'mysql', 'mariadb', 'oracle'] as const
export type SqlDatabase = (typeof SQL_DATABASES)[number]
export const SQL_DATABASE_NAMES: Readonly<Record<SqlDatabase, string>> = { postgres: 'PostgreSQL', sqlserver: 'SQL Server', mysql: 'MySQL', mariadb: 'MariaDB', oracle: 'Oracle' }
