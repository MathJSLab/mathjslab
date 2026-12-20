# First staged release: mathjslab 2.11.0

## Publication completed

`mathjslab@2.11.0` was published on **2026-12-20 at 20:09:21.820 UTC**. The
maintainer approved the staged package in the browser on DESKTOP-01, and the
waiting VM-01 terminal confirmed publication. A separate credential-free,
read-only registry query at **20:10:42.980 UTC** verified:

| Item              | Verified value                                                                                    |
| ----------------- | ------------------------------------------------------------------------------------------------- |
| Published version | `mathjslab@2.11.0`                                                                                |
| `latest`          | `2.11.0`                                                                                          |
| `beta`            | `1.7.0-b1`, unchanged                                                                             |
| SHA-1 / SHASUM    | `8d7486079ab8ed5bcf7e919caec2fb49dfb1cd78`                                                        |
| SHA-512 integrity | `sha512-IGlNKAaymSDAzkIy5TgE7S6KEfxwzgEKkToc2TtRQbdLviOA/bNTrmxzVK44n9p0P8YdZ1OPrKFsUyDp4l20Ig==` |

Both registry digests matched the preserved tarball and `release.json` exactly.
The local evidence is `test-results/release-verification-2.11.0/registry.json`;
the public package is
[mathjslab 2.11.0](https://www.npmjs.com/package/mathjslab/v/2.11.0). This
completes live acceptance of the Stage Only upload, human approval and
public-verification flow. Tokens and account security were not changed.

The procedure below records how this first release was prepared and approved.
It is historical for version 2.11.0: do not rebuild or submit that published
version again. Preserve its artifact and receipt as publication evidence.

## Preparation and approval procedure

The initial TypeScript 6 artifact was superseded during the authorized
[dual-compiler migration](typescript-toolchain.md) and its archived copy was
subsequently deleted at the maintainer's request. The published 2.11.0 artifact
contains the migrated toolchain and reviewed release notes.

This is a runbook, not authorization to execute a release. Preparing this
document does not change the package version, upload a stage, approve a
publication, commit, push, tag or create a GitHub release. Use the scripts
described in [npm publishing](npm-publishing.md).

Local preparation of version 2.11.0 was authorized separately on 2026-12-20.
That preparation authorization did not itself permit staging, publication or
Git operations. Subsequent separately authorized actions completed publication
as recorded above. The procedure retains the separation between preparation,
staged upload, human approval and final verification.

## Version and release contents

Prepare **2.11.0**, a minor release: the release notes add public `interp1` and
`polyfit` functionality. The reviewed changes are additive; no breaking API
change has been identified. The notes also cover the new staged publishing
workflow. See the [local preparation record](release-preparation-2.11.0.md) for
dependency updates, validation and preparation corrections.

Before publication on 2026-12-20, a credential-free public-registry query
reported:

| Item                                | Value      |
| ----------------------------------- | ---------- |
| Published `latest`                  | `2.10.0`   |
| Existing `beta`                     | `1.7.0-b1` |
| Proposed `2.11.0` already published | No         |
| Target release dist-tag             | `latest`   |

The query does not reserve the version or prove there is no pending stage.
Recheck both public versions and stages immediately before release. Preserve
`beta=1.7.0-b1`; no dist-tag repair or manual tag move is planned.

Minor-version selection follows [Semantic Versioning](https://semver.org/).

## Before the authorized release

On VM-01, open the VSCode terminal in:

```text
H:\workarea\mathjslab-project\mathjslab-repositories\mathjslab
```

1. Confirm the intended source and reviewed release scope. Git was clean and
   synchronized with `origin/main` at `fd96f60` when this runbook was started;
   this runbook records the subsequent preparation and migration. Pushes, tags
   and GitHub releases remain separately authorized.
2. Confirm the saved stage-only token has not expired. For optional diagnostic
   reads, run the following directly in PowerShell, one line at a time:

    ```powershell
    .\script\npm-stage-session.ps1 -Action Enter
    npm whoami --fetch-retries=0 --fetch-timeout=15000 --logs-max=0
    npm stage list mathjslab --json --fetch-retries=0 --fetch-timeout=15000 --logs-max=0
    npm view mathjslab version dist-tags versions --json --fetch-retries=0 --fetch-timeout=15000 --logs-max=0
    .\script\npm-stage-session.ps1 -Action Leave
    ```

    Require `sergiolindau`, no conflicting `2.11.0` stage/publication, and an
    understood tag state. Failure or changed registry state stops preparation
    for reassessment. Do not infer that `[]` alone validates publish
    permission.

3. On DESKTOP-01 (Debian), use Chrome directly inside its RDP session, with the
   Google account holding the working passkey. Confirm a fresh npm login as
   `sergiolindau` works with passkey/PIN. Keep that session available. Do not
   use recovery codes for routine authentication.
4. Version metadata is already 2.11.0. For a fresh preparation only, after
   explicit authorization, the local metadata command is:

    ```powershell
    npm version 2.11.0 --no-git-tag-version --ignore-scripts
    ```

    Do not repeat it for the already prepared 2.11.0 artifact. It updates
    package/lock metadata without a version commit, Git tag or version
    lifecycle scripts. Do not run it while the target version is still only a
    proposal. Inspect package.json and both lockfile version fields afterwards.
    Keep the existing lockfile tracking policy.

5. Prepare `CHANGES.md` for 2.11.0: move the relevant entries out of
   `Unreleased`, retain their supported-domain limitations, and remove the
   historical "No version bump or publication" preparation sentence from the
   new release notes. Check README, generated API docs and consumer contracts.
   Keep old preparation records historical; do not treat their previous gate
   reports as a fresh 2.11.0 validation.
6. Confirm the new version has no existing local release directory. If
   `test-results/npm-release/mathjslab-2.11.0/` already exists, inspect it and
   determine whether this is a resume, rather than overwriting or rebuilding.

The
[npm version reference](https://docs.npmjs.com/cli/v12/commands/npm-version/)
documents these Git/lifecycle controls. The commands above are future steps;
they were not executed when preparing this runbook.

## One command on VM-01, only when upload is authorized

In an interactive VSCode terminal, run:

```powershell
npm run do:all
```

No separate token-loading command is required for this release command.
`do:all` retains the established preparation sequence: clean, dependency and
shared-resource updates, parser/key/type generation, formatting/lint, tests,
documentation, production bundles, installed-package validation and publishing
tests. It preserves a tarball and receipt, then runs `release:resume`.

Preparation can change dependencies, source formatting, generated docs and
resources. Review its output; a failure stops the chain. Keep required build
tools and consumer prerequisites available. Do not claim that successful tests
from before the dependency update validate its results.

On Windows, the registry phase automatically loads the saved token with the
DPAPI adapter. It stages the preserved tarball with public access and the saved
`latest` tag. It then displays the stage ID and pauses for browser approval.
The files to preserve are:

```text
test-results/npm-release/mathjslab-2.11.0/mathjslab-2.11.0.tgz
test-results/npm-release/mathjslab-2.11.0/release.json
```

At this pause, **the version is not yet publicly installable**. Do not change
the version, rebuild, rerun `do:all` or modify the preserved receipt/tarball.
`do:all` does not run Git commits/pushes, tags or GitHub releases.

### Optional first-release checkpoint before any npm write

For an extra review boundary on this first release, split the same sequence:

```powershell
npm run release:prepare
```

This performs local preparation and preserves the artifact, but uploads nothing
to npm. Inspect the final dependency/source/docs diff and validation results.
If changes are required, stop and prepare a replacement deliberately; do not
edit an artifact that has already been staged.

Once that exact artifact is accepted and staging is explicitly authorized:

```powershell
npm run release:resume
```

This uses the already prepared artifact and reaches the same human-approval
pause. **Choose one preparation route; do not run `do:all` after
`release:prepare`.** That would repeat preparation instead of resuming.

## Approval on DESKTOP-01

1. In the authenticated Chrome session on DESKTOP-01, open npm account
   settings, then **Staged Packages**.
2. Find exactly `mathjslab@2.11.0`. Check the version, `latest` tag and
   expected submitting identity. Record the stage ID displayed in the VM-01
   terminal; compare it with the website if the interface exposes it.
3. Compare the tarball SHASUM shown by npm with `shasum` in the preserved
   `release.json`; inspect/download the staged contents if needed. The final
   script will separately verify SHA-512 integrity after publication.
4. Wait for npm validation to finish. If the approval button is disabled or the
   identity/content/tag differs, stop and investigate rather than changing
   security settings or retrying an upload blindly.
5. Only with explicit authorization for final publication, click **Approve**
   and complete the passkey/PIN challenge. This action publishes the version.
6. Wait for the website to report success. Return to the still-waiting VM-01
   terminal and press **ENTER** once.

The CLI does not approve on the maintainer's behalf. ENTER triggers only one
registry read and succeeds only when version, saved integrity and target tag
match. This is the official
[npm staged approval flow](https://docs.npmjs.com/staged-publishing/).

## Completion and acceptance

Require successful public verification from the waiting terminal. An additional
read-only check, if desired, is:

```powershell
npm view mathjslab@2.11.0 version dist.integrity --json --fetch-retries=0 --fetch-timeout=15000 --logs-max=0
npm view mathjslab dist-tags --json --fetch-retries=0 --fetch-timeout=15000 --logs-max=0
```

Expected: exact `2.11.0`, integrity matching the preserved receipt,
`latest=2.11.0` and unchanged `beta=1.7.0-b1`, unless a separate concurrent
maintainer action has been reviewed. Do not move tags automatically to resolve
a discrepancy. The manual checks do not replace the scripted integrity gate.

Only after verification should publication-dependent consumer/release work
continue. Record the stage ID, artifact/receipt location and validation
outcome. This successful first release completes live acceptance of stage-only
upload, human approval and public verification. The old token still remains
until a separate explicit decision authorizes revocation. Git commit/push, tags
and GitHub releases remain independently authorized operations.

## Failure or interruption

| Situation                                          | Action                                                                                             |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Build/test/preparation failure                     | Stop before staging; inspect output and the local artifact directory before preparing again.       |
| Token expired or authentication failed             | Stop and update only the stage credential after authorization; preserve the old publication token. |
| Terminal closed or approval wait interrupted       | Run `npm run release:resume` to reconcile the preserved artifact without rebuilding.               |
| Browser approval already succeeded                 | Run `npm run release:complete`, or resume; require matching public integrity/tag.                  |
| ENTER pressed before approval completed            | Verification fails safely; finish the authorized browser step and run `npm run release:complete`.  |
| Stage rejected, absent or upload outcome uncertain | Inspect npm first; no automatic resend. `--retry` requires a deliberate authorized decision.       |
| Published artifact, version or tag differs         | Stop; do not change the receipt, force publication or repair tags automatically.                   |

Nothing in this runbook authorizes an actual staging upload or publication.
