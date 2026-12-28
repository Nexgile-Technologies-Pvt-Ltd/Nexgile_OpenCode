# Write the file with your test accounts

This page is for the person who knows your test system. The test agent of Nexgile opens your web application in a browser, goes
through test cases and records the results. For a case that needs somebody signed in, it needs a test account. You describe the
accounts in a small file in your repository, and a project admin approves the file and sets the passwords in Nexgile. It takes
about ten minutes.

**No password is ever in the file.** The file says which password belongs to which account. The password itself is typed into
Nexgile once, is kept encrypted, and cannot be read back. The agent does not see it: its browser types it.

## 1. Make accounts for testing

Make the accounts in your **test** system, one for each kind of user that your test cases name, such as a customer and an
administrator. Do not use the account of a person. Test data that the agent creates stays in your test system.

## 2. Write the file

Put a file with the name `browser.json` into a folder with the name `.nexgile` at the top of a repository that is connected to the
project, on its default branch. Copy this example and change the address and the accounts:

```
{
  "environments": {
    "staging": {
      "kind": "staging",
      "url": "https://staging.shop.contoso.com",
      "accounts": {
        "customer": {
          "email": "test.customer@contoso.com",
          "password": "secret:shop-customer"
        },
        "admin": {
          "username": "test-admin",
          "password": "secret:shop-admin"
        }
      }
    }
  }
}
```

The file is JSON: it takes no comments and no comma after the last entry, and each name stands only once.

- **The environment** has a name of your choice, here `staging`. It starts with a letter from A to Z and has up to 32 of those
  letters, digits, `-` and `_`. A file can have several.
- **`kind`** is one of `dev`, `staging` or `preview` for a test system. The agent never opens an environment of the kind
  `production`. `local` is the machine of a developer, which a test run in the cloud does not reach.
  A cloud run that [tries its own change out](run-in-cloud.md#how-your-application-is-started) uses the accounts of `local`.
- **`url`** is the address of the application. The accounts are used on the pages of this address only.
- **Each account** has a name of your choice, here `customer` and `admin`, with the same letters as the name of an environment. Write
  the words that your test cases use: the agent finds the right account by its name. When your test cases are not in English, take the
  English word: the agent finds `customer` for a case that says 顾客.

## 3. The fields of an account

| Field | What you write |
| --- | --- |
| `email` | The email address, as it is typed at the sign-in. |
| `username` | The user name, when the sign-in asks for one. |
| `password` | `secret:` and a key of your choice, such as `secret:shop-customer`. The key has up to 100 letters, digits, dots, dashes and underscores. A password itself is refused. |
| `authenticator` | For an account with a one-time code from an app: `secret:` and a key. Its value in Nexgile is the setup key that your system shows when the app is set up, and the browser types the code of the moment. |

An email address or a user name that nobody may see can be written as `secret:` and a key, too.

## 4. When the sign-in is at another address

Many applications send people to another address to sign in, such as `login.microsoftonline.com` for Microsoft Entra ID, or your own
sign-in server. The browser types a password only on addresses that the environment names, so add these under `"sites"`:

```
{
  "environments": {
    "staging": {
      "kind": "staging",
      "url": "https://staging.shop.contoso.com",
      "sites": ["https://login.contoso.com"],
      "accounts": {
        "customer": {
          "email": "test.customer@contoso.com",
          "password": "secret:shop-customer"
        }
      }
    }
  }
}
```

A test system that has a new address for every build is of the kind `preview`. Leave out `url` and name the addresses under `"sites"`,
such as `["*.preview.contoso.com"]`.

## 5. Approve the file and set the passwords

This is for a project admin, in the project's settings under **Test accounts**.

1. Press **Check the file**. The page lists the environments and accounts, and each problem of the file with its place. A change that
   was just merged can take a minute to arrive. What has a mistake is left out until it is put
   right: one account, or the whole environment when a field is misspelt.
2. Under **Named by the file, with no value yet**, press **Set value** for each key and type the password.
3. Press **Approve this file**. A later change of the file has to be approved again.

The test system must also be on the list under **Network access** in the settings of the organisation, and so must a sign-in server at
another address. The next test run uses the new list; it may wait up to two minutes for it. The agent's browser reaches the usual web
ports only, 80 and 443: an address such as `https://staging.shop.contoso.com:8443` cannot be tested.

## 6. Try it

Open a test run, press **Run with agent**, enter the address and choose the environment of the file. Begin with one case that needs an
account. When the agent could not sign in, it records the case as **Blocked** and says why. To run a case again, set its
result back to **Untested** first.

## What a test run does not use

The same file also serves the Nexgile app on a developer's computer. A test run in the cloud leaves these entries alone:

| Entry | Why |
| --- | --- |
| `start`, `seed`, `reset` | Commands. A test run starts no command of the file. |
| `"password": "seed"` | The password that the `seed` command gives the account. Write `secret:` and a key instead. |
| `op://…` and `vault:…` | Passwords from 1Password or from another store on a computer. Write `secret:` and a key instead. |
| `env:…` | Values of a file `.env`. A test run finds them only when that file is in the repository, where a password should not be. Write `secret:` and a key instead. |
| `"network"` | The sign-in that a web server asks for in a small window before the page appears, and client certificates. A test run cannot answer them: let the test system open without them for the test agent, or test it by hand. |
| `secret:` with a slash in the key | Only the app on a computer can keep such a value. Write the key without a slash. |

`"password": "generate"` works: the browser makes up a new password for each run, for a case that registers a new user. The same
account serves a case that a wrong password is refused: the agent types no password that is written in a test case, so name the
account in the case, such as "sign in as the stranger".
