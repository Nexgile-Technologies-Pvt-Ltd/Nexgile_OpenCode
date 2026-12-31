type Run = (sql: string) => Promise<void>

export const up = (run: Run): Promise<void> => run('create table parcels (id text primary key, name text, street text, town text, state text)')
export const down = (run: Run): Promise<void> => run('drop table parcels')
