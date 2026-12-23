# Tester Mini Projects

These small standalone projects exercise the copyable standards through the
documented `.config/mise` layout. Each fixture commits
`.config/mise/mise.lock` for the Linux tool assets used by the repository gate.
Their job is to prove that a strict template runs after copying, not to require
every downstream project to keep every check.

Run all tester projects from the repository root:

```sh
MISE_TRUSTED_CONFIG_PATHS="$PWD" mise run //testers/...:standards:check
```

The root is an explicit mise monorepo with `testers/*` config roots,
per-fixture lockfiles, and a scheduler width sized for the maintainer
workstation in the root config. The native monorepo scheduler provides
project-prefixed output and failure propagation while every fixture owns its
configuration and tools. Run one fixture through the same root namespace with,
for example:

```sh
mise run //testers/python:standards:check
```

To run the same gate from inside a fixture:

```sh
cd testers/ts
MISE_TRUSTED_CONFIG_PATHS="$PWD/../.." mise run standards:check
```

The fixture list comes from [`standards.manifest.toml`](../standards.manifest.toml).
The root's `testers/*` discovery pattern contains no duplicate profile
inventory; the drift checker proves that every discovered fixture is declared
and every declared fixture exists. Declared mirror files must stay
byte-for-byte aligned with their template source. Undeclared fixture source and
tests are intentionally fixture-owned.

After changing a pinned tool version or fixture mise config, refresh the
affected lockfile from that fixture directory with mise's native command:

```sh
MISE_TRUSTED_CONFIG_PATHS="$PWD/../.." mise lock --platform linux-x64
```

A task started from the repository root cannot install the Go fixture's `go:`
tools, because mise looks for their `go` in the root's tools. After a fresh
clone or a change to one of those pins, install them from the fixture before you
run the root gate:

```sh
cd testers/go
MISE_TRUSTED_CONFIG_PATHS="$PWD/../.." mise install
```

Off an Ubuntu 26.04 host, refresh the Swift fixture with the procedure in
[the Swift profile](../Swift/README.md#dependencies).
