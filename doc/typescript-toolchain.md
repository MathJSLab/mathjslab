# TypeScript toolchain

The development toolchain uses two compilers deliberately. Native TypeScript
7.1.2 performs project type checking, declaration emission and webpack
compilation through ts-loader 10.0.0. The `typescript` compatibility alias
continues supplying the classic TypeScript 6 API to Jest/ts-jest, ESLint,
documentation generation, declaration normalization and shared key-table
generation. No shared helper migration is required.

Use a development Node.js version compatible with npm and ts-loader; the
existing staged-release requirement of Node.js >=22.14.0 also satisfies the
loader's >=22.12 requirement. The migration is validated on Node.js 26.12.1.

## Dependency selection

```json
{
    "@typescript/native": "npm:typescript@7.1.2",
    "typescript": "npm:@typescript/typescript6@^6.0.2",
    "ts-loader": "10.0.0"
}
```

The compatibility wrapper currently has package version 6.0.2 and loads the
6.0.3 compiler/API through its existing `@typescript/old` dependency. Both
webpack configurations explicitly set `compiler: '@typescript/native'`. Loader
10 does not support the classic API even though it remains installed.

The narrow npm override under `ts-loader` maps its nominal `typescript` peer to
`$typescript`. Its upstream peer assumes that the package named `typescript` is
the native compiler, whereas this project intentionally gives that name to the
classic compatibility package. The override expresses that alias layout; it
does not select the loader's runtime compiler. The explicit loader option
selects the separately pinned native 7.1.2 package, and the loader checks its
native API when loading it. No global `--force` or `--legacy-peer-deps` setting
is introduced. Review the override together with any future compiler/loader
upgrade.

The pre-existing project `.npmrc` still sets `legacy-peer-deps=true`. An npm
installation succeeding is therefore not, by itself, evidence that every peer
range is satisfied. The final `npm ls` diagnostic still identifies madge 8's
existing `^5.4.4` TypeScript expectation against the classic version 6 alias.
This was already present before migration; its cycle-analysis gate passed. The
nominal loader-peer mismatch from the initial alias experiment is no longer
listed after the scoped override. A full peer-tree cleanup remains separate
work; no strict-peer-install claim is made here.

`check:types`, `check:types:es2015` and `build:types` invoke the native
compiler entry point through Node explicitly, avoiding PATH/global `tsc`
selection or binary-name collisions. `check:types:classic` explicitly invokes
`tsc6`. The installed-consumer gate checks the emitted public declarations with
both compilers. `test:candidate` includes the native, classic and ES2015
checks.

Webpack uses `output.module: true` for module bundles, replacing the removed
`experiments.outputModule` flag in the main factory and consumer-adapter build.
The consumer-adapter loader no longer passes `onlyCompileBundledFiles`, which
ts-loader 10 rejects. Existing project config files continue defining scope.
For that adapter-only test build, `compilerOptions.rootDir` is the already
configured common consumer-repository root. The adapters are in neighboring
repositories, so retaining mathjslab's root produces TS6059 with the new
loader. No neighboring repository or global compiler root was modified.

## Automated update policy

`npm run update` retains the established install/shared-resource sequence and
uses:

```text
npx npm-check-updates -u --target semver
```

The updater selects releases inside each existing declared semver range. Exact
native/compiler-loader versions remain exact. The TypeScript 6 alias retains
its compatibility package and major series. Caret and tilde ranges keep their
respective allowed updates, including the stricter semantics for 0.x packages;
the updater does not silently replace them with a new major series. Changing
these boundaries is an explicit package.json edit requiring review.

This is a range policy, not a guarantee that every upstream release within a
range is bug-free. Keep the existing validation gates after dependency updates.
The existing untracked lockfile policy is unchanged; transitive versions can
still change within allowed constraints when the lockfile is regenerated.

A read-only updater probe used an exact older native alias and loader, plus
`eslint: ^9.0.0` while major 10 was available. It retained the protected
aliases and exact versions and proposed only `eslint: ^9.39.5`. The real
`npm run update` is also exercised during migration validation.

## Migration validation and artifacts

The local migration logs and pre-change snapshot are under
`test-results/typescript-7-migration/`. Initial native/classic general checks,
native ES2015 checks, API-document freshness, classic key generation and native
declaration emission passed. Full candidate validation results follow.

The first `npm run test:candidate` passed 13 gates, then failed its final
installed-consumer gate with the adapter `rootDir` error above. Its report is
preserved at `test-results/candidate-o5frhP/report.json`, including the failure
and an empty `sourceChanges` list. After changing only the consumer adapter's
root, its consumer gate, lint check and both general compiler checks passed.
Previously passing implementation gates were not repeated for this scoped
test-adapter correction. This was not an uninterrupted passing `test:candidate`
invocation.

| Validation                                          | Result                                                                                                                       |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Live updater-policy fixture                         | Exact aliases/loader retained; ESLint stayed within major 9                                                                  |
| Real `npm run update`                               | Passed; protected versions unchanged                                                                                         |
| Compiler selection                                  | Classic API 6.0.3; native API 7.1.2; loader 10.0.0                                                                           |
| Loader API guard                                    | Native API loads; selecting classic API is rejected                                                                          |
| Native/classic general types and native ES2015      | Passed; both general checks repeated after adapter fix                                                                       |
| Declaration emission, key generation, API freshness | Passed                                                                                                                       |
| Formatting/lint                                     | Passed; full lint has 55 warnings, no errors                                                                                 |
| Cycles                                              | None across 177 files                                                                                                        |
| Unit                                                | 84 suites, 1,878 tests passed without retry                                                                                  |
| Integration                                         | 26 suites, 1,211 tests passed                                                                                                |
| Production bundles                                  | All 11 passed; web size warnings remain                                                                                      |
| Bundle tests                                        | 11 suites, 34 tests passed                                                                                                   |
| Publishing workflow                                 | 26 mocked-registry tests passed                                                                                              |
| Benchmark harness/smoke                             | 5 harness tests and smoke workloads passed                                                                                   |
| Installed consumers after root fix                  | 24 examples across three locales, classic/native declaration checks, runtime/numeric cycles and native browser Worker passed |

The consolidated record is
`test-results/typescript-7-migration/validation-report.json`; its status
records the targeted consumer retry instead of replacing the original failed
report. Validation used the existing temporary Windows trusted-CA environment
from local release preparation. No persistent TLS configuration was changed.
Installation still reports the existing 19 moderate development-tool audit
findings; no forced audit fixes were applied.

The previous TypeScript 6 artifact and receipt were first archived to prevent
accidental reuse. The maintainer subsequently requested their deletion during
final review; that obsolete archive has been removed. After migration
validation, the active replacement was packed locally at:

```text
test-results/npm-release/mathjslab-2.11.0/mathjslab-2.11.0.tgz
test-results/npm-release/mathjslab-2.11.0/release.json
```

Final review removed a duplicate TypeScript entry from `CHANGES.md`; the later
release-note update also records the local validation fixes. Both updates
repacked the unsubmitted artifact without recompiling. Consult the active
`release.json` for the current integrity digests and `latest` tag. Comparing
every packed file with the validated tarball in `test-results/release-K4KZUQ/`
confirmed 121 unchanged files; only the release notes differ. Packed version,
manifest and notes match the working tree, and the lockfile version is 2.11.0.
The comparison and archive-deletion checks are recorded in
`test-results/final-review-2.11.0/artifact-verification.json`. The subsequent
release-note-only repack was checked in the same way; its current receipt and
unchanged-file comparison are recorded in
`test-results/release-notes-2.11.0/verification.json`.

The maintainer subsequently submitted and approved this exact artifact. Version
2.11.0 was published on 2026-12-20 at 20:09:21.820 UTC; independent read-only
verification at 20:10:42.980 UTC matched both registry digests to the preserved
tarball and receipt, with `latest=2.11.0` and unchanged `beta=1.7.0-b1`. The
submission marker now records the completed upload attempt. Preserve the
published artifact and receipt unchanged; do not rebuild or resubmit 2.11.0.
See the
[publication record](first-staged-release-2.11.0.md#publication-completed) and
`test-results/release-verification-2.11.0/registry.json`.

Migration validation performed no npm staging, publication, commits, pushes,
tags, GitHub releases or credential changes. At that checkpoint Git HEAD was
`fd96f6073761901b88ed36517ae6f42b3c4ad5a6`. Subsequent separately authorized
actions committed and pushed preparation as `1192268`, followed by the
maintainer's staged upload and browser approval. The current documentation
update records publication with a local commit only; it does not create a Git
tag or GitHub release or push these documentation changes.

See the [preceding compatibility assessment](typescript-7-assessment.md),
[ts-loader compiler option](https://github.com/TypeStrong/ts-loader#compiler),
[webpack experiment removal](https://webpack.js.org/configuration/experiments/)
and
[npm-check-updates target policy](https://github.com/raineorshine/npm-check-updates#target).
