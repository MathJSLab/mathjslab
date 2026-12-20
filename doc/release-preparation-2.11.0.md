# Local preparation of mathjslab 2.11.0

This record describes the preparation before the dual-compiler migration. Its
original tarball and receipt were archived during migration and later deleted
at the maintainer's request during final review. See
[the current toolchain record](typescript-toolchain.md) before selecting an
artifact for release; the historical artifact does not contain that migration.

Preparation was authorized on 2026-12-20. Staging, npm publication, commits,
pushes, tags and GitHub releases were not authorized or executed.

## Scope

- Set package and local lockfile metadata to 2.11.0 without version lifecycle
  scripts or Git operations. Keep the existing untracked lockfile policy.
- Move `interp1` and `polyfit` notes into 2.11.0 and describe staged publishing
  and the development-tool updates in `CHANGES.md`.
- Run the existing preparation sequence, including its dependency updates,
  shared-file synchronization and generated artifacts.

## Preparation issues and bounded corrections

`npm run release:prepare` was executed, but did not finish in one uninterrupted
invocation. Preserve the attempt logs rather than interpreting a later resumed
step as a successful original invocation.

1. The globally available `npm-check-updates` initially rejected the local TLS
   certificate chain. Export the public certificates already trusted by Windows
   into the ignored run directory and supply them only to preparation processes
   through `NODE_EXTRA_CA_CERTS` and `NPM_CONFIG_CAFILE`. TLS verification
   remains enabled; no trust store or persistent npm setting was changed. Use
   temporary Git Schannel configuration for the shared-resource clone.
2. A bootstrap dependency download was interrupted (`ECONNRESET`). Its retry
   reused the cache and succeeded.
3. Prettier and ESLint traversed a protected fixture from earlier stage-session
   tests. Exclude `test-results/**` from the format glob and global lint ignore
   list, without changing that directory's permissions. Formatting and lint
   then passed; lint reported zero errors and 55 warnings.
4. The unit run passed 83 of 84 suites and 1,877 of 1,878 tests; the
   educational consumer fixture exceeded Jest's default five-second limit. Its
   isolated suite passed all 32 tests with a 30-second limit. Set that limit
   only on the affected test and rerun its suite without a command-line timeout
   override: all 32 tests passed. The other 83 unit suites were not rerun after
   this timeout-only change.
5. `ts-loader` 10 requires TypeScript >=7.1 and failed against this project's
   TypeScript 6 compiler. Keep the existing `^9.6.2` range. Exclude `ts-loader`
   from `npm-check-updates` major-range rewriting; normal npm installation can
   still select compatible releases within version 9. A compiler migration is
   outside this preparation.

The remaining preparation steps were resumed in their original order after each
failure. No stage, publish, resume or complete registry command is part of
these recovery steps.

## Validation results

| Gate                       | Result                                                                                                       |
| -------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Types, formatting and lint | Passed; lint has 55 warnings and no errors                                                                   |
| Circular dependencies      | None across 177 files                                                                                        |
| Unit tests                 | 83 suites passed in the main run; the remaining suite passed its 32-test retest after the timeout correction |
| Architecture               | 1 suite, 9 tests passed                                                                                      |
| Compatibility              | 14 suites, 938 tests passed                                                                                  |
| Parser fixtures            | 3 suites, 208 tests passed                                                                                   |
| Function infrastructure    | 2 suites, 11 tests passed                                                                                    |
| Package sources            | 5 suites, 5 tests passed                                                                                     |
| M-file fixtures            | 1 suite, 40 tests passed                                                                                     |
| API documentation          | Regenerated; no content difference                                                                           |
| Production build           | All 11 bundles passed; web bundles retain size warnings                                                      |
| Bundle tests               | 11 suites, 34 tests passed                                                                                   |
| Installed release          | Runtime/numeric session cycles and native browser Worker passed                                              |
| Publishing workflow        | 26 tests passed with mocked registry operations                                                              |
| Documentation freshness    | `npm run docs:check` passed                                                                                  |
| Final diff whitespace      | `git diff --check` passed                                                                                    |

## Credentials and dependency audit

Preparation uses an isolated, credential-free npm configuration and cache in
`test-results/prepare-2.11.0-nbicww/`. The original npm configuration, old
token and protected Stage Only token remain unchanged.

The dependency update initially changed 20 development dependency declarations;
19 remain changed after restoring the compatible `ts-loader` range. The runtime
dependency declarations remain unchanged. `npm audit` reported 19 moderate
findings, zero high and zero critical, involving development tooling including
the Jest and TypeDoc trees. Its JSON report was saved for separate review; no
forced audit fixes were applied.

## Evidence

The ignored directory `test-results/prepare-2.11.0-nbicww/` contains a
pre-change snapshot, run metadata, attempt logs, targeted retest and dependency
audit. The final continuation, `release-prepare-build-final.log`, exited zero
on 2026-12-20 at 15:20:37 UTC and completed the remaining gates, pack and
chronometer stop. This document does not claim a fresh uninterrupted successful
`release:prepare` invocation or live acceptance of staged publishing.

Original artifact and receipt paths at this historical checkpoint (subsequently
superseded; use the current toolchain record for the active artifact):

```text
test-results/npm-release/mathjslab-2.11.0/mathjslab-2.11.0.tgz
test-results/npm-release/mathjslab-2.11.0/release.json
```

The artifact was 1,885,663 bytes, targeted `latest`, and matched both receipt
digests. At this checkpoint its version and notes matched the working tree, and
it was byte-identical to the tarball installed and validated in
`test-results/release-Lr6CoH/`. No submission was attempted.

At that checkpoint Git HEAD was `fd96f6073761901b88ed36517ae6f42b3c4ad5a6` and
preparation changes were uncommitted. No additional consumer/application gate
outside `release:prepare` had been executed. Later migration validation and the
replacement artifact are recorded in the current toolchain record.
