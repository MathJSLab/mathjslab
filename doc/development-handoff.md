# Development resumption and application handoff

The local package is version 2.10.0. The registry audit recorded on 2026-12-19
in [release preparation](release-preparation.md) identifies that version as
already published. Treat the November candidate reports as historical evidence,
not validation of the current working tree. No version bump or publication is
part of development resumption.

The core consolidates Hermitian eig correctness, retained assignments, loaded
scripts, validations, dynamic execution, class protocols, reproducible
randomness, educational math, benchmarks and numeric session creation. Current
domains and explicit rejections remain in [capabilities](capabilities.md).

## Reproducible core gate

```sh
npm run docs
npm run test:candidate
```

`docs` updates the generated reference deliberately before validation. The gate
checks it with `docs:check`, which never rewrites the file. The complete gate
checks isolated publishing tests (simulated npm, no registry access),
general/ES2015 types, docs, cycles, units, integration, declarations,
production bundles, bundle tests, benchmark harness/smoke and the installed
tarball with Node/browser/app/Markdown consumers. It does not publish, commit,
bump versions, fix lint or modify source/docs/configuration files. A source
fingerprint before/after the gate enforces that property. Build artifacts, test
reports and temporary consumer installations are expected outputs.

Logs and fsynced progress records are under `test-results/candidate-*`; a
failed step stops the gate and leaves a final report. Run the gate again after
any required source change. Offline installations can use the existing
`MATHJSLAB_RELEASE_OFFLINE=1` and `MATHJSLAB_RELEASE_NPM_CACHE` settings;
normal dependency/cache preparation remains the host's responsibility. Sibling
app and Markdown checkouts and a Chromium executable are required for the
consumer gate.

## Resuming work in this checkout

1. Review `git status --short` and preserve existing local work. The publishing
   changes add a staged upload workflow; see
   [npm publishing](npm-publishing.md).
2. Run `npm run test:publishing`, formatting and lint checks on changed files.
   The complete candidate gate also runs these publishing regressions.
3. Run `npm run docs:check`; regenerate with `npm run docs` only when needed.
4. Run `npm run test:candidate` and inspect its final `report.json` and step
   logs. A failed step stops the sequence; later steps have not been verified.
5. Record the exact report directory, results and environmental blockers. After
   a source correction rerun the complete gate; do not combine historical
   successes into a claim that the current candidate passed.

Use `test:candidate` for validation. `release:prepare` updates dependencies and
rewrites files, and `do:all` additionally submits to npm staging. Neither is a
substitute for the non-publishing candidate gate.

Live numeric backend switching is supported while preserving workspace and
aliases, subject to conversion precision limits. Older benchmark/audit notes
record earlier restrictions; [numeric sessions](numeric-sessions.md) and the
[current matrix](capabilities.md) define the current contract.

## Unreleased polynomial fitting

The working tree now includes single-output `polyfit(X,Y,n)` on number and
decimal backends. It fits finite vector observations using scaled,
column-equilibrated pivoted Householder QR, returns descending raw-coordinate
coefficients and rejects insufficient numerical rank. See the
[fitting contract](educational-math.md#polynomial-least-squares-single-output-vector-subset)
for degree, shape, precision and range limits. Statistics/normalization
outputs, weights and rank-deficient fallback remain outside this subset.
Package version remains 2.10.0; these additions are unreleased.

Verification passed: 62 focused tests in five suites (fitting, educational
math, interpolation, function signatures and architecture), general/ES2015
types, API-reference freshness, dependency cycles, declarations, all production
bundles and 34 distribution tests. Lint and formatting checks passed. Fitting
regressions include noisy residual orthogonality, pivot/permutation recovery,
complex Y, repeated X, decimal-only distinctions, extreme scales, explicit rank
and range failures, non-mutation, retained arguments and cancellation.

The installed tarball passed Node and native browser Workers, numeric-session
checks, the extended fitting fixture, selected app/Markdown adapter checks and
24 example executions across three locales. Chrome 159 exercised four Workers
and 80 delays. Local evidence is under
[release-6NP8qp](../test-results/release-6NP8qp/),
[regressions](../test-results/polyfit-regressions.log),
[build](../test-results/polyfit-build.log),
[bundle tests](../test-results/polyfit-bundles.log) and
[consumer log](../test-results/polyfit-consumers.log).

A comparison-based test was corrected to inspect structured numeric data when
precisionCompare intentionally rounds its tiny tolerance. One educational
fixture timeout occurred under concurrent checks; the final isolated run passed
with the original timeout unchanged. Webpack retains nine web size and
performance-recommendation warnings. These results make no performance claim
and do not replace full application UI tests.

The complete `test:candidate` has now passed with polyfit; see the current
full-gate record below. The focused checks above are supplementary evidence,
and the earlier interpolation-only gate remains historical. No version bump,
commit, staging upload or publication was performed.

## Unreleased linear interpolation

The working tree now adds explicit-coordinate linear `interp1` on number and
decimal backends. Its supported forms, domain restrictions, shapes, missing
queries and extrapolation rules are in the
[interpolation contract](educational-math.md#linear-interpolation-explicit-coordinate-vector-subset).
Package version remains 2.10.0; these additions are unreleased.

Verification after this addition passed: 42 focused interpolation/educational/
signature tests, nine architecture tests, general TypeScript checking,
API-reference freshness, cycle analysis, declaration generation, all production
bundles and 34 bundle tests. The final interpolation-only rerun also passed
with nonuniform segment slopes and NaN/Inf fill cases. Lint and formatting
checks passed for the changed feature files.

The installed-tarball consumer gate passed with the extended educational
fixture, Node/browser Workers and application/Markdown adapters (24 example
executions in three locales). Local evidence is under
[release-jvxKtn](../test-results/release-jvxKtn/),
[build log](../test-results/interp1-build.log),
[bundle tests](../test-results/interp1-bundles.log),
[regressions](../test-results/interp1-regressions.log) and
[consumer log](../test-results/interp1-consumers.log).

The complete `test:candidate` including interpolation and polyfit has now
passed; see the current polyfit record below. The focused interpolation checks
above are supplementary evidence. No version bump, commit, staging upload or
publication was performed. Full application UI tests remain separate.

## Complete candidate validation with polyfit (2026-12-19)

All 13 candidate steps passed on Node v26.12.1, from 17:41:50 to 18:04:43 UTC
(22 minutes 53 seconds). The local
[report](../test-results/candidate-5j59V1/report.json) and sibling step logs
identify this run. The source fingerprint check returned `sourceChanges: []`:
no source, test, documentation or configuration file changed during the gate.
These artifacts are ignored by Git and available in this checkout.

- Publishing workflow: 19 simulated tests passed, with no real staging call.
- Unit: 1,878 tests in 84 suites passed, including fitting and argument
  cancellation (11 tests and one suite more than the pre-polyfit full gate).
- Integration: 1,211 tests passed: nine architecture, 938 compatibility, 208
  parser, 11 function infrastructure, five source exports and 40 m-file tests.
- General/ES2015 types, API-reference freshness, cycle analysis, declarations
  and all production bundles passed; 34 distribution tests in 11 suites passed.
- All five benchmark harness tests and the smoke profile passed. Individual
  timings include substantial variability; no matched-baseline comparison was
  run, so this is execution/result verification, not a performance claim.
- The installed tarball passed Node and native browser Workers, numeric-session
  creation/isolation/live switching/reset/cancellation/disposal and selected
  app/Markdown adapter checks with the fitting fixture. All 24 application
  example executions in three locales passed. Chrome 159 exercised four Workers
  and 80 delays.

Consumer artifacts are under [release-uFU0tD](../test-results/release-uFU0tD/);
the
[smoke report](../test-results/benchmarks/run-2026-12-19T18-03-13-866Z.json)
preserves benchmark measurements. Installation used
`MATHJSLAB_RELEASE_OFFLINE=1` and `test-results/installed-release-cache`.
Webpack retained nine web asset-size, entrypoint-size and
performance-recommendation warnings across three web bundles; every compilation
succeeded. No failure required a code correction, and the previously observed
concurrent fixture timeout did not recur.

The full gate passes within the documented polyfit/interpolation subsets; it
does not extend numerical accuracy guarantees or establish complete
MATLAB/Octave compatibility. Full application UI tests, other-platform CI and
live token/2FA validation remain separate.

No version change, commit, staging upload or publication was performed. Only
this handoff record was updated after validation; its formatting, local links
and diff whitespace were checked separately. The report fingerprint identifies
the working tree before this documentation update.

## Historical candidate validation with interp1 (2026-12-19)

The complete gate passed all 13 steps on Node v26.12.1, from 16:25:59 to
16:49:35 UTC (23 minutes 37 seconds). The local
[report](../test-results/candidate-06ffDB/report.json) and its sibling step
logs identify this run; these artifacts are ignored by Git and available in
this checkout. The source fingerprint check returned `sourceChanges: []`.

- Publishing workflow: 19 simulated tests passed, with no real staging call.
- Unit: 1,867 tests in 83 suites passed, including interpolation and retained
  argument cancellation (seven tests and one suite more than the prior gate).
- Integration: 1,211 tests passed: nine architecture, 938 compatibility, 208
  parser, 11 function infrastructure, five source exports and 40 m-file tests.
- General and ES2015 types, API-reference freshness, cycle analysis,
  declarations and all production bundles passed; 34 distribution tests in 11
  suites passed.
- All five benchmark harness tests and the smoke profile passed. Smoke verifies
  execution and computed results; timings were noisy and were not compared
  against a matching baseline, so this run establishes no performance change.
- The installed tarball passed Node and native browser Worker checks, numeric
  session creation/isolation/live switching/reset/cancellation/disposal and
  selected app/Markdown adapter checks with the interpolation fixture. All 24
  application example executions across three locales passed. Chrome 159
  exercised four Workers and 77 delays.

Consumer artifacts are under [release-oyAqzM](../test-results/release-oyAqzM/).
Installation used `MATHJSLAB_RELEASE_OFFLINE=1` with the existing
`test-results/installed-release-cache`. Webpack emitted nine web asset-size,
entrypoint-size and performance-recommendation warnings across the three web
bundles; all compilations succeeded. There was no failure requiring a code
change. Full application UI coverage, other-platform CI and live token/2FA
validation remain outside this local gate.

No version change, commit, staging upload or publication was performed. This
result section and the updated validation pointers were added after the gate;
only this documentation file changed after validation, and its formatting,
local links and diff whitespace were checked separately. The report's
fingerprint identifies the working tree before this documentation record.

## Historical validation before interp1 (2026-12-19)

The complete candidate gate passed on Node v26.12.1 in 28 minutes 43 seconds.
The local report is
[candidate-49gRiW](../test-results/candidate-49gRiW/report.json) (ignored
artifacts; available in this checkout). All 13 steps passed and the source
fingerprint check reported no changes during execution.

- Publishing: 19 isolated tests passed; no real staging operation was run.
- Unit: 1,860 tests in 82 suites passed.
- Integration: 1,211 tests passed (architecture, compatibility, parser,
  function infrastructure, source exports and m-files).
- General/ES2015 types, API freshness, cycles, declarations and all production
  bundles passed; 34 distribution tests passed.
- All five benchmark harness tests and the smoke profile passed. This checks
  workload correctness and execution, not a performance comparison or speedup.
- The installed tarball passed Node and native browser Worker checks, numeric
  creation/isolation/live switching/reset/cancellation/disposal, and selected
  application/Markdown adapter checks. There were 24 app example executions in
  three locales; the browser check used Chrome 159, four Workers and 74 delays.

The tarball/consumer artifacts are under
[release-KFUmcP](../test-results/release-KFUmcP/). Dependency installation used
`MATHJSLAB_RELEASE_OFFLINE=1` and the existing
`test-results/installed-release-cache`. Webpack reported web asset/entrypoint
size warnings; there were no failed gate steps. These checks do not replace
full application UI tests, live token/2FA validation or CI on other platforms.
No version change, commit, staging upload or publication was performed.

This result section was added after the gate completed. Immediately following
that run, edits were limited to this record and its formatting. The gate report
identifies the pre-record, pre-interpolation working tree; see the unreleased
feature verification above for later changes.

## Next application changes

1. Install the verified tarball into the application development environment;
   keep core and runtime/Worker assets from the same build. Do not substitute
   source imports for the installed package check.
2. Hosts can pass initial numeric preferences through
   `createSession({numeric})` or runtime `sessionDefaults.numeric`. The
   application exposes user selection through `configure('real',...)`,
   preserving workspace; see [numeric session contracts](numeric-sessions.md).
3. Live switches explicitly convert numeric graphs, preserving references and
   execution context. Number conversion has native precision and range limits.
   Do not replay prior code. A separately requested new session still starts
   with a fresh workspace and its own lifecycle.
4. Show the actual fixed precision for number arithmetic. Validate decimal
   precision/precisionCompare coherently. Confirm that app-owned runtime hooks
   and Markdown-owned sessions receive the intended numeric defaults.
5. Add native-library variants of Horner, polynomial products and trapezoidal
   integration examples; use `rng` for reproducible examples. Existing examples
   remain valid and are included in core consumer regressions.
6. Run the complete application dev/browser tests: simultaneous sessions,
   backend replacement, nested waits/loading, plots, cancellation, timeout,
   reset/dispose, Markdown diagnostic mapping and Worker cache refresh. The
   core adapter tests cover selected contracts, not the full application UI.

## Publication boundary

Future publication requires a deliberately chosen unused version, synchronized
package/lock metadata, reviewed release notes and a fresh gate against the
exact artifact. Do not attempt to republish 2.10.0. Review consumer peer ranges
and full application tests before staging a new version.

Follow [npm publishing](npm-publishing.md): preserve the tarball with
`release:pack`, submit only when authorized with `release:stage`, then run
`release:complete` after human approval. A successful staging command means
awaiting approval; it does not establish public availability. Keep Git and
consumer release operations separate. This development gate publishes nothing
and makes no claim of complete MATLAB/Octave parity or universally
interruptible numerical kernels.
