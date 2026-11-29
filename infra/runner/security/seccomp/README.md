# Docker's default seccomp profile

`docker-default-v0.2.4.json` is `seccomp/default.json` of [github.com/moby/profiles](https://github.com/moby/profiles)
at tag `seccomp/v0.2.4`, byte for byte (SHA-256 `785b2429264afba4d594320337cb17f144f3c7d51585f9805eef72e28f4f9334`).
It is the profile Docker Engine 29.9.3 builds in: `go version -m $(which dockerd)` lists
`github.com/moby/profiles/seccomp v0.2.4`. Licence: Apache-2.0, Copyright The Moby Authors (the repository's
own `LICENSE` is the same licence).

`../seccomp-runner.json` is made from it by `../generate.ts` (`buildRunnerSeccomp` in `../seccomp.ts`), and
`../__tests__/profile.test.ts` fails when either file changes without the other. To move to a newer Docker
profile, see "Updating" in `../README.md`.
