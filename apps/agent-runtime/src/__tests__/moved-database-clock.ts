/** The clock of a database, as it is for the login of a program: the other half of `moved-clock.ts`. Both go on together, because a program that sees them far apart holds one for wrong (#1690). */
import type { SQL } from 'bun'

/** `login` finds its `now()` here first, and not in PostgreSQL itself, also when it works as another role. */
export async function movesDatabaseClock(owner: SQL, login: string): Promise<{ setAhead(ms: number): Promise<void> }> {
  const [{ name }] = (await owner`select current_database() as name`) as [{ name: string }]
  await owner.unsafe(`
    create schema moved_clock;
    create table moved_clock.ahead (ms bigint not null);
    insert into moved_clock.ahead values (0);
    create function moved_clock.now() returns timestamptz language sql stable as $$ select pg_catalog.now() + ms * interval '1 millisecond' from moved_clock.ahead $$;
    create function moved_clock.clock_timestamp() returns timestamptz language sql volatile as $$ select pg_catalog.clock_timestamp() + ms * interval '1 millisecond' from moved_clock.ahead $$;
    grant usage on schema moved_clock to public;
    grant select on moved_clock.ahead to public;
    alter role ${login} in database ${name} set search_path = moved_clock, pg_catalog, public`)
  return {
    async setAhead(ms) {
      await owner`update moved_clock.ahead set ms = ${ms}`
    },
  }
}
