# Change a key or a password of the Runtime

How to change the keys and passwords in the [settings](runtime.md) while cases are open, because their time is over or because one has leaked. The commands are those of [the guide for a cluster](install.md); elsewhere, `bun run src/main.ts` in place of `kubectl exec deploy/agents -- /app/nexgile-agent-runtime`.

## The encryption key

`encryptionKeys` open what the database keeps encrypted: the keys of the cases, hidden values, stored secrets, the accounts that people have connected, calls of action workers, sessions and the key for Studio. The first key encrypts what is new, the others open what is older. Each key has a name, and **a name never gets another value**: the program does not start then.

1. Make a key of 32 random bytes, and keep it where the others are, apart from the copies of the database:

   ```sh
   openssl rand -base64 32
   ```

2. Put it **in front** of the others under a name of its own, such as the month, and give the settings to every program, one after the other as in any other change:

   ```yaml
   encryptionKeys:
     - { id: key-2027-01, key: { env: ENCRYPTION_KEY_2027_01 } }
     - { id: key-1, key: { env: ENCRYPTION_KEY } }
   ```

   As long as a program with the older settings works, the new key encrypts nothing, because that program could not open it. The log says `first_key_waits` and names those programs. A few seconds after the last one is gone, it says `first_key_encrypts`, and you do nothing for that.
3. Encrypt everything anew with it. The programs work on meanwhile, and nobody has to do anything again:

   ```sh
   kubectl exec deploy/agents -- /app/nexgile-agent-runtime keys renew
   ```

   It goes through all areas, and says how far it is and what does not open because somebody changed it in the database. When it was stopped, start it again: it goes on where it was. Exit code 1 says why something is still encrypted with an old key, or which programs do not have the new one.
4. Look what still needs the old key:

   ```sh
   kubectl exec deploy/agents -- /app/nexgile-agent-runtime keys list
   ```

   | It says | What to do |
   | --- | --- |
   | nothing needs it any more | Take the key out of the settings. Keep it in your key service for as long as you keep copies of the database from its time |
   | nothing is encrypted with it any more | Leave it in the settings, behind the others. The signatures of the older [lists of the record](record.md) can be checked only with it, and actions of [forgotten cases](record.md#delete-the-personal-data-of-one-case) are known only with it, so that none is done a second time |
   | opens what is older | Do step 3 again |
   | encrypts nothing yet | A program that works now does not have it. The log of the others names it |
   | is not in the settings, and something needs it | Put it back behind the others |

**To go back** to the settings of before is possible until the new key encrypts. After that, put the new key behind the old one and do not take it away: `keys renew` then encrypts everything with the old one again.

**During an update**, a program of an older version does not say which keys it has. A new key waits for it as for a program that lacks it.

**A program does not start without a key that something needs**, and says which key and what needs it. In a rollout, the first new program stops there, and those with the older settings go on.

### When a key has leaked

Do steps 1 to 4 at once. Whoever has the old key reads what is in a copy of the database from before step 3, so delete the copies that you do not need. In the database itself it opens nothing any more after that. It can stay in the settings: a key that is known does no harm there. Whoever has it could sign a list of the record from its time, so compare such a list with the copy at `record.copies`.

### When nobody has a key any more

The program does not start, because people would find out much later, in a case that cannot be read. When you are sure, write it into the settings:

```yaml
encryptionKeys:
  - { id: key-2027-01, key: { env: ENCRYPTION_KEY_2027_01 } }
  - { id: key-1, lost: true }
```

| What it has encrypted | What becomes of it |
| --- | --- |
| Personal data of cases | Nobody can read it again: the Console shows such a case as one whose personal data was deleted, and [a copy](record.md) says `"personalData": "key lost"`. What happened, and when, stays in the record |
| Open cases | They go on, and what is written from now on can be read. A step that needs a value which stood in the personal data fails, and names the key. [End such a case](stops.md) and start it anew |
| Questions to action workers | The run asks again by itself. An answer that a worker gave and no run has read is lost, and the step fails with `key_lost` |
| Stored secrets | [Store them again](secrets.md#give-a-secret-to-the-runtime) |
| Accounts of people, sessions | People connect their accounts and sign in again |
| Studio | [Connect it again](connect-studio.md) |
| Signed lists of the record | Their signatures cannot be checked with the settings any more. Whoever has the [public key](record.md) of that time can still check them |

When somebody finds the key after all, put it back with its value: everything of before can be read again.
