---
owner: CTL-9
last_reviewed: 2027-01-01
alerts: []
---
# Runbook: an organisation's own key

For whoever runs the platform. What it is for and how a customer sets it up: [customer-keys.md](../cloud/customer-keys.md).

## An organisation is locked

`customer_key_locked` in the log, `customer_key.locked` in the organisation's audit log. It means that the key in the customer's account said no twice, or did not
answer for ten minutes. **It is the customer's choice or the customer's mistake, and only they can end it.** Nobody here can open the data, and nobody should try to
get around the lock: it is what the customer was promised.

1. Look at why: `select state, trouble, trouble_since, trouble_said from org_customer_keys where org_id = '…'`. `trouble_said` is the code that their cloud
   answered with, never more.
   - `refused`: the key is switched off, planned for deletion or gone, or the right was taken away. Tell the customer's Owner what their cloud said.
   - `no_answer`: look whether others have it too. One organisation: their key is not reachable from the internet, or their cloud limits its calls. Many of the
     same cloud: that cloud has a failure, or our own way out does (`customer_key_failed` by `fault`).
2. When the key works again the lock goes within a minute, or when an Owner presses **Check**. `customer_key.unlocked` says so, and the machines start.

**Many at once, and the fault is ours** (our identity address cannot be reached, a wrong certificate, a broken release): every key answers `no_right` or nothing. Repair
that first. The identity document and its keys have to answer from outside: `curl -s https://<app>/.well-known/openid-configuration`. Stopping the watch keeps
nobody from being locked for long: what is in memory ends after ten minutes.

## Turning the offer off

`bun run admin flags kill cloud.customer_keys …` ([kill-switches.md](kill-switches.md#cloudcustomer_keys)) stops **new** ones: nobody can name a key or put data under
one. Whoever has one keeps it, with the watch, the lock, **Check** and the way back. It can do nothing else: data that lies under a customer's key cannot be read
without it, whatever a switch says.

## A change-over stands still

`select state, move from org_customer_keys where state like 'moving%'`. `move.stuck` says why: `storage`, `key` or `other`. It goes on by itself every half a minute for
the first two. For `other`, look for `customer_keys.move` in the log: a value that does not decrypt stops it, and `keys.ts verify` names it. Nothing is lost
meanwhile: each value and each file is readable at every step, the done ones and the others.

## The database without the customer

The commands are those of [secrets-and-keys.md](../cloud/secrets-and-keys.md) (`bun apps/platform-api/scripts/keys.ts …`).

- **A rotation of the master key** (`keys.ts rotate-master`) works for these organisations too, without their cloud: only the outer wrapping changes.
- **A new data key for one organisation** (`rotate-org`, and the yearly one) needs the customer's key. While it is away the job says so and comes again.
- **`keys.ts verify`** lists the organisations whose own key is away in a line of their own. They are no damage.

## Going back to a release from before this

Migration 0804 only adds. The release from before runs with it, and reads everything of every organisation **but** those with a key of their own: it does not
know of the second wrapping, so their secrets and files answer with an error, and nothing is damaged. So before going back, list them
(`select org_id from org_customer_keys where state <> 'named'`) and tell them, or ask their Owners to change back to the key of the platform first.

## Drill: restoring with such an organisation

Once in half a year, beside [the other restore drills](backups.md). It shows that a backup of an organisation with its own key is worth something, and what it is
worth without the key. It needs a PostgreSQL of this machine with its `pg_dump`, and takes about 20 seconds:

```sh
TEST_DATABASE_URL=postgres://<admin>@127.0.0.1:<port>/postgres bun run test:platform customer-keys/__tests__/restore
```

It makes an organisation with secrets and files under its own key, takes a backup with `pg_dump` and a copy of the storage, puts both into an empty database
and an empty storage, and starts a second service there. Then it looks at three things:

1. **With the key:** every secret and every file opens, byte for byte, and the watch asks the key from there. Nobody had to enter anything.
2. **The key is taken away after the backup:** the restored organisation is locked within two minutes, as the one it came from.
3. **The key is deleted:** nothing of it opens, and the other organisation of the same backup is there.

The last run (1 January 2027, a developer's machine): 40 values and 5 files, all open 0.2 seconds after the restored service began; locked at the second look.

**In a restore of staging or production** ([restore-database.md](restore-database.md)), look at these organisations by hand:

1. The restored service needs the identity address of before (`PLATFORM_IDENTITY_ISSUER`, or `PLATFORM_PUBLIC_URL` where that is not set) and its signing keys, or
   the customers' clouds do not know it. Under another address every organisation with a key of its own is locked. That ends when the address is back.
2. `select org_id, state, trouble, trouble_said from org_customer_keys where state <> 'named'`: after two minutes `trouble` is empty for each whose key works.
3. A service that is only a copy to look at needs no way to the customers' keys. Then these organisations are locked in it, and everything else can be looked at.

**A restore to a moment before a change-over** brings back wrappings of then. They open as long as the key of then still exists. An organisation that changed from
one key to another and deleted the first one loses what the older backup holds. Say so when somebody asks for an older restore.
