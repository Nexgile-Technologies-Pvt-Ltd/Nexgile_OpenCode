# Change a key or a password of the Runtime

How to change the keys and passwords in the [settings](runtime.md) while cases are open, because their time is over or because one has leaked. The commands are those of [the guide for a cluster](install.md); elsewhere, `bun run src/main.ts` in place of `kubectl exec deploy/agents -- /app/nexgile-agent-runtime`.

## The encryption key

`encryptionKeys` open what the database keeps encrypted: the keys of the cases, hidden values, stored secrets, the accounts that people have connected, sessions and the key for Studio. The first key encrypts what is new, the others open what is older. Each key has a name, and **a name never gets another value**: the program does not start then.

1. Make a key of 32 random bytes, and keep it where the others are, apart from the copies of the database:

   ```sh
   openssl rand -base64 32
   ```

2. Add it **behind** the others under a name of its own, such as the month, and put the settings into every program. Now each of them can open what the new key will encrypt:

   ```yaml
   encryptionKeys:
     - { id: key-1, key: { env: ENCRYPTION_KEY } }
     - { id: key-2027-01, key: { env: ENCRYPTION_KEY_2027_01 } }
   ```

3. When every program has it, move it to the front, and put the settings into every program again.
4. Encrypt everything anew with it. The programs work on meanwhile, and nobody has to do anything again:

   ```sh
   kubectl exec deploy/agents -- /app/nexgile-agent-runtime keys renew
   ```

   It goes through all areas, and says how far it is and what does not open because somebody changed it in the database. When it was stopped, start it again: it goes on where it was. Exit code 1 says that something is still encrypted with an old key.
5. Look what still needs the old key:

   ```sh
   kubectl exec deploy/agents -- /app/nexgile-agent-runtime keys list
   ```

   | It says | What to do |
   | --- | --- |
   | nothing needs it any more | Take the key out of the settings. Keep it in your key service for as long as you keep copies of the database from its time |
   | nothing is encrypted with it any more | Leave it in the settings, behind the others. The signatures of the older [lists of the record](record.md) can be checked only with it, and actions of [forgotten cases](record.md#delete-the-personal-data-of-one-case) are known only with it, so that none is done a second time |
   | opens what is older | Do step 4 again |
   | is not in the settings, and something needs it | Put it back behind the others |

**When a key has leaked**, do the same at once. Whoever has the old key reads what is in a copy of the database from before step 4, so delete the copies that you do not need. In the database itself it opens nothing any more after that. It can stay in the settings: a key that is known does no harm there. Whoever has it could sign a list of the record from its time, so compare such a list with the copy at `record.copies`.

**When nobody has a key any more**, the program does not start, because people would find out much later, in a case that cannot be read. When you are sure, write it into the settings:

```yaml
encryptionKeys:
  - { id: key-2027-01, key: { env: ENCRYPTION_KEY_2027_01 } }
  - { id: key-1, lost: true }
```

What it has encrypted cannot be read by anybody again. Secrets have to be [stored again](secrets.md#give-a-secret-to-the-runtime), people sign in and connect their accounts again, and Studio is [connected again](connect-studio.md).

**A program does not start without a key that something needs**, and says which key and what needs it. In a rollout, the first new program stops there, and those with the older settings go on.
