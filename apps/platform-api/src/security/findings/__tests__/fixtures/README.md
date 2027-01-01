# Files of five real scanners

What five open scanners write today (SARIF 2.1.0), made on 31 December 2026 from the released source of four open projects. `real-tools.test.ts` reads them.
Nothing in them was changed by hand. They hold names of files, lines and a few lines of source, under the licence of the project that they come from.

| File | Made by | From | Licence of the source |
|---|---|---|---|
| `bandit.sarif` | Bandit 1.9.4 (Apache-2.0): `bandit -r requests -f sarif` | [requests 2.31.0](https://pypi.org/project/requests/2.31.0/) | Apache-2.0 |
| `ruff.sarif` | Ruff 0.16.9 (MIT): `ruff check --isolated --select S --output-format sarif src` | [urllib3 2.2.1](https://pypi.org/project/urllib3/2.2.1/) | MIT |
| `flawfinder.sarif` | Flawfinder 2.0.20 (GPL-2.0-or-later, used as a program only): `flawfinder --sarif src/c/…` | [cffi 1.17.1](https://pypi.org/project/cffi/1.17.1/) | MIT |
| `gosec.sarif` | gosec 2 (Apache-2.0): `gosec -fmt sarif .` | [archiver v3.5.1](https://pkg.go.dev/github.com/mholt/archiver/v3@v3.5.1) | MIT |
| `zizmor.sarif` | zizmor 1.34.0 (MIT): `zizmor --offline --format sarif .github/workflows/…` | [gorilla/csrf v1.7.2](https://pkg.go.dev/github.com/gorilla/csrf@v1.7.2) | BSD-3-Clause |

`ruff.sarif` names each file by its whole path on the machine that it ran on, as a build server does.
