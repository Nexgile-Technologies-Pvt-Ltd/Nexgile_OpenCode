# secret-repo

Globex Dev's private repository in the local stack's fake GitHub (installation 1002). The tenant-isolation suite
(OPS-12, `infra/tests/isolation/`) checks that nothing of Acme Dev can read it. The `isolation-fixtures` seed adds
`CANARY.txt` with a random value on the first start, so a leak can be searched for by that value.
