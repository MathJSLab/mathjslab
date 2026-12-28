# Local npm staged publishing

The release has two phases: prepare and submit locally, then verify publication
after a maintainer approves on npmjs.com with 2FA. `npm run do:all` combines
the phases in one terminal command, pausing for human approval before
verification. There is no approval polling. The scripts never approve, reject,
change account security, create Git tags or GitHub releases. `do:all` does not
commit or push. Existing `git:*` commands, including `git:all:npm:publish`,
remain explicit operations requiring separate authorization; the latter commits
and pushes before staging.

The first staged release, `mathjslab@2.11.0`, was published and independently
verified on 2026-12-20. See the
[publication record and runbook](first-staged-release-2.11.0.md).

To hand this workflow to another chat or project, copy the
[reusable staged-publishing prompt](staged-publishing-handoff-prompt.md).

## Requirements and account validation

Use npm >=11.15.0 and Node.js >=22.14.0, also satisfying the installed npm
CLI's own Node engine requirement. The audited npm 12.2.0 requires
`^22.22.2 || ^24.15.0 || >=26.0.0`; Node 26.12.1 is compatible. These are
release tool requirements, separate from the package's consumer engines.

Before creating a replacement token, sign in as `sergiolindau` in a browser
with a usable security key/passkey. Confirm package write access, 2FA enabled,
an actual successful authentication challenge, and saved recovery codes. An
already-open session or CLI `whoami` alone does not validate 2FA. Consider a
second independent authenticator. Do not send passwords, tokens, OTPs or
recovery codes through chat, command arguments or screenshots. Using a recovery
code triggers a 72-hour security hold that prevents publishing and token
creation. Do not use recovery codes for routine approval.

The VM can upload with its token while another browser approves directly on
npmjs.com, avoiding cross-device Bluetooth authentication in the VM. The tested
setup uses VM-01 for token-based operations and Chrome on DESKTOP-01 (Debian),
accessed through RDP, for passkey authentication. Publication of 2.11.0
validated the complete upload, browser approval and registry-verification path
without a vTPM or ESXi infrastructure change. Review the package/version/tag
and artifact before each future approval. A successful login or protected token
creation does not replace that release's explicit authorization and 2FA
approval.

## Stage-only token and Windows configuration

On npmjs.com, open Access Tokens, Generate New Token. With authorization to
create it, use `MathJSLab Stage Publishing`, select only `mathjslab`, choose
`Read and write (stage only)`, and give organizations `No access`. Leave Bypass
2FA unchecked: staging defers the 2FA challenge to approval. Choose a short
initial expiry such as 30 days if offered, and record its renewal date without
recording the token in the repository. Stage-only tokens still permit moving
dist-tags and deprecating versions, so protect them as write credentials.

Keep the current token and user `.npmrc` intact until the replacement is fully
validated. The repository `.npmrc` contains only `legacy-peer-deps=true` and
must not contain a literal token. Create a separate user-owned configuration
outside the checkout, for example `$env:USERPROFILE\.npmrc-stage`, containing:

```ini
registry=https://registry.npmjs.org/
//registry.npmjs.org/:_authToken=${NPM_TOKEN}
```

### Persistent protected storage on VM-01

The Windows-only helper `script/npm-stage-session.ps1` saves a SecureString
using Windows DPAPI through `Export-Clixml`. Its dedicated directory grants
access only to the current Windows user. The protected file is
`%LOCALAPPDATA%\MathJSLab\npm-stage\token.clixml`, outside the repository.
DPAPI binds the saved credential to that Windows user and machine; copying this
file to Debian or another Windows installation does not transfer access.
[Microsoft documents this behavior](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.utility/export-clixml).

In the PowerShell window where the new stage-only token has already passed
`npm whoami` and `npm stage list`, save it without pasting it again:

```powershell
.\script\npm-stage-session.ps1 -Action Save -FromEnvironment
```

This refuses capture unless `NPM_CONFIG_USERCONFIG` selects the separate stage
configuration, verifies encryption/decryption locally, and refuses to overwrite
existing storage. It neither runs npm nor verifies token permissions itself;
save the token already validated for this workflow. If the token is not loaded,
omit `-FromEnvironment` and paste it only into the helper's hidden prompt.
Never put the literal token in command arguments.

Close that terminal and open a fresh PowerShell 7 session under the same
Windows user. For diagnostics with ordinary npm commands, load the credential
in the current terminal with:

```powershell
.\script\npm-stage-session.ps1 -Action Enter
npm whoami --fetch-retries=0 --fetch-timeout=15000 --logs-max=0
npm stage list mathjslab --json --fetch-retries=0 --fetch-timeout=15000 --logs-max=0
```

Run the helper directly in the current PowerShell process. Using `npm run`,
`pwsh -File` in a child process, or another terminal to enter the session
cannot populate the parent shell's environment. `Enter` sets only process
variables: `NPM_TOKEN`, `NPM_CONFIG_USERCONFIG` and `NODE_USE_SYSTEM_CA=1`. It
does not edit PowerShell profiles or persistent user/machine environment
variables. Loading is deliberate per release session; the token need not be
pasted again. This manual step is optional during releases: the Node release
entry point automatically invokes `script/npm-stage-run.ps1` on Windows for
`release:stage`, `release:resume` and `release:complete`. The adapter loads the
saved credential, runs the Node command with it, restores its previous
environment and returns the command's exit code. The secret is inherited by the
child process, never printed or passed as a command argument. It cannot leak a
changed environment back into the VSCode terminal. A missing/corrupt credential
stops the command instead of falling back to the original token.

This adapter is needed only for the chosen Windows DPAPI storage. On Linux and
macOS the release entry point runs directly with standard npm authentication
configured for that platform; PowerShell and the Windows credential file are
not required. The `package.json` release commands remain Node/npm commands.

When finished, restore all three previous process values with:

```powershell
.\script\npm-stage-session.ps1 -Action Leave
```

Repeated `Enter` preserves the first environment snapshot for `Leave`. Closing
the terminal also ends the loaded session. `-Action Status` reports existence
and session flags without exposing the token. Original `.npmrc` files and the
original npm token are never modified. To rotate only the stored stage token,
first load/validate its replacement, then deliberately use
`-Action Save -FromEnvironment -Replace`; no remote token is revoked by this
helper. Local persistence does not extend the npm token's expiration date.

The token is plaintext in the process environment while loaded and is inherited
by child processes. Do not print it, dump the environment, or persist it using
`setx`. DPAPI and directory ACLs do not protect it from malicious processes
already running as the same user or from a compromised VM. Keep the token in a
secure vault for recovery if the Windows profile or VM is lost; retain the
original npm credential until the complete staged workflow has been validated.

Run `npm run test:stage-session` on Windows for isolated tests with dummy
credentials: DPAPI round trip, restricted ACLs, cross-session loading, safe
replacement, restoration, child-adapter success/failure and failures. These
tests execute no npm registry commands and do not use the real token. The
helper does not weaken execution policy; if the host blocks a script, inspect
that error rather than disabling policy globally.

Configuration precedence is CLI, `npm_config_*` environment, project `.npmrc`,
user config, global config, built-in defaults. The selected userconfig
preserves the original credential for rollback. Check overrides without dumping
config or token values. `NPM_TOKEN` alone is not automatically authentication:
the `.npmrc` reference is required. Missing variables must be resolved before
use.

In the audited VM, ordinary Node TLS validation failed while using the Windows
CA store succeeded. Where this applies, set `NODE_USE_SYSTEM_CA=1` for the
release session, restoring its prior value afterwards. Keep `strict-ssl`
enabled; never use `NODE_TLS_REJECT_UNAUTHORIZED=0`. Verify the CA trust policy
with the machine administrator if necessary. The release scripts do not change
persistent TLS settings; only the explicit storage helper saves a
DPAPI-protected credential.

## Preparation, submission and approval

Choose a new version deliberately and synchronize package/lockfile metadata.
The audited local version 2.10.0 is already public and cannot be sent again.
The migration itself does not bump it. Review release notes and generated docs.

With explicit authorization for a real staging upload:

```powershell
npm run do:all
```

`release:prepare` retains the existing
clean/update/generation/format/lint/test/ documentation/build sequence, adds
installed-package release validation, packs the tarball and stops the build
chronometer. It updates dependencies, downloads resources and rewrites
source/docs/configuration as the original preparation did; it is not a harmless
audit or a resume command. It does not commit or push. `do:all` then runs
`release:resume`, which stages the preserved artifact and displays its stage
ID. It pauses in the VSCode terminal while the maintainer reviews and approves
on npmjs.com using DESKTOP-01. Once approval is complete, press ENTER in that
same terminal. This performs one registry verification and succeeds only when
the version, integrity and tag match. ENTER does not approve or bypass 2FA. If
approval is still pending or the read fails, the command stops unsuccessfully;
it does not poll, approve automatically, or rebuild/re-upload the artifact.

The recurring release flow requires no separate PowerShell command on VM-01:
only `npm run do:all`, the human browser approval and ENTER. Credential saving
is a one-time setup, repeated only when rotating the token. Build/preparation
runs before the automatic Windows credential adapter is launched. Git remains
explicitly separate by maintainer preference, using the existing `git:*`
scripts; invoking `do:all` does not authorize or run those Git operations.

| Script                          | Purpose                                                                     |
| ------------------------------- | --------------------------------------------------------------------------- |
| `do:all`                        | Existing preparation, staging, human-approval pause and public verification |
| `release:prepare`               | Existing preparation/tests and preservation of the tarball; no upload       |
| `release:resume`                | Stage/reconcile the preserved artifact, pause and verify; no rebuild        |
| `release:stage` / `npm:publish` | Stage/reconcile only; success can mean awaiting approval                    |
| `release:complete`              | Verify public version, integrity and tag only                               |
| `release:pack`                  | Preserve already built/tested artifacts                                     |
| `git:all`                       | Explicit Git add, commit and push                                           |
| `git:all:npm:publish`           | Existing explicit Git operations followed by staging only                   |

For an already built and tested candidate, pack separately:

```powershell
npm run release:pack
# For a prerelease or deliberate non-latest release:
# npm run release:pack -- --tag beta
npm run release:stage -- --dry-run
```

`release:pack` does not run build/tests on its own. The complete optional
`npm run test:candidate` gate remains available before packing. The tarball and
small receipt are preserved under
`test-results/npm-release/mathjslab-VERSION/`. Packing refuses to overwrite an
existing directory. Keep this directory until the release is finished; it is
ignored by Git and excluded from the npm package. The receipt binds name,
version, registry, tag and SHA-512 integrity to the bytes. Do not edit it. If
preparation fails partway, inspect/archive that directory manually before
packing again. Do not run two release processes concurrently.

`release:stage --dry-run` writes nothing to the registry, uses the preserved
tarball, and queries public versions and pending stages. It refuses mismatches.
For a version already public or staged, it reports that existing state without
calling publish, even in dry-run mode. Dry-run does not establish that a new
token can upload or that 2FA approval works.

When separately authorized, submit with `npm run release:stage` (the historical
`npm:publish` is now an alias). The script calls the official
`npm stage publish <tarball> --access=public --tag=<saved-tag>` with lifecycle
scripts disabled. It records that submission was attempted before sending and
displays the stage ID after success. There is no direct `npm publish` fallback.
The maintainer reviews and approves in the website's Staged Packages tab using
the physical device. The tag is immutable in the stage; changing it requires a
human rejection and a newly prepared submission.

## Completion and interrupted releases

For the one-command flow, approve in the browser and press ENTER in the waiting
terminal. If interrupted, continue without preparation or another manual
credential load:

```powershell
npm run release:resume
```

It reuses the same artifact and reconciles with npm. If already published with
matching integrity/tag, it succeeds without prompting again. If still staged,
it pauses again for approval. Ctrl+C or terminal EOF interrupts the wait and
leaves the preserved release available for resume. An interactive terminal is
required before `release:resume` can stage anything. For noninteractive
automation, keep the two explicit phases, `release:stage` and
`release:complete`, with human approval between them.
`release:resume --dry-run` does not wait for approval and is allowed
noninteractively.

For the separate-phase flow, after browser approval run:

```powershell
npm run release:complete
```

This reads the registry once, verifies the exact saved version, SHA-512
integrity and intended dist-tag, and succeeds only when all agree. It does not
require the current build directory to match: the preserved artifact is
authoritative. Changing the local package version prevents accidental
completion of another release. Additional publication-dependent work must run
only after this command succeeds. Git operations and GitHub releases remain
separately authorized.

Repeating `release:stage` reconciles against npm before uploading: a matching
published artifact is confirmed; an existing pending stage is reported without
another upload. A different artifact or tag blocks the workflow. Published
verification uses SHA-512; pending-stage metadata is matched using npm's legacy
shasum, version and tag, and is not a substitute for human artifact review.

If completion finds a pending stage, it exits unsuccessfully. If neither a
public version nor a pending stage is found, it stops: rejection, removal and
uncertain delivery cannot be inferred from an empty list. Inspect npmjs.com. If
a prior submission was attempted, ordinary staging refuses to resend. Only
after resolving the outcome and obtaining authorization, use:

```powershell
npm run release:stage -- --retry
```

It reconciles again and reuses the same tarball. A failed/expired token,
network failure, unknown response or integrity mismatch stops the script.
Errors never trigger approval, rejection, dist-tag repairs, token rotation or
release tasks. No continuous polling or automatic retransmission is used. An
intentionally changed dist-tag must be reviewed manually; completion never
moves it back.

## Lifecycle behavior and validation boundary

The npm 12.2.0 implementation makes directory-based staging run
`prepublishOnly`, `prepack`, `prepare`, `postpack`, `publish` and `postpublish`
before human approval. Approval does not run local scripts later. This project
currently defines none of these hooks. The wrapper rejects newly introduced
hooks until their semantics are reviewed and uses prebuilt tarballs with
`--ignore-scripts` throughout. Future post-publication work belongs after
`release:complete`, never in `postpublish`.

Run `npm run test:publishing` for isolated tests with simulated npm responses.
They do not contact the registry. They run in `test:candidate`,
`release:prepare` and the release-validation workflow. The candidate gate never
runs `release:stage`, including its dry-run form. Formatting/lint, local
packing, integrity checks, official CLI dry-run and registry reads are
permitted without registry writes. A successful real upload, 2FA approval and
final verification are still required before retiring the original token; each
needs the relevant explicit authorization. Account/package security settings
remain unchanged.

## Migration acceptance status (2026-12-20)

The configuration and validation that do not write to npm are complete:

- The maintainer confirmed `sergiolindau` and 2FA enabled for authorization and
  publishing. Passkey/PIN authentication succeeded in Chrome on DESKTOP-01
  (Debian), accessed through RDP.
- The maintainer created the package-restricted stage-only token and confirmed
  `npm whoami` returns `sergiolindau` and `npm stage list mathjslab --json`
  returns `[]` from VM-01.
- After saving the token with the Windows helper, the maintainer repeated those
  queries successfully in a fresh PowerShell session without pasting the token.
  The original token and original user `.npmrc` remain preserved.
- The Windows storage tests passed 13 checks using fictitious credentials,
  including DPAPI protection, restricted permissions, loading in a new process,
  replacement, failure handling and restoration of the prior environment.
- The publishing tests cover the approval pause, interruption, noninteractive
  refusal and Windows adapter selection, as well as the registry states. An
  official CLI pack/stage dry-run also passed offline, without credentials or
  lifecycle scripts, and returned no stage ID. `--force` was used only together
  with `--dry-run=true` and `--offline` to inspect the already-published
  version; it is not part of the release procedure.

No package version was changed for migration validation. The last registry
queries reported `latest=2.10.0`, `beta=1.7.0-b1` and no pending stages.
Preserved local 2.10.0 artifacts must not be treated as a new release or used
to overwrite the published package.

Live acceptance remains pending until the next explicitly authorized release:
successful upload with the stage-only token, human review and 2FA approval on
DESKTOP-01, then successful `release:complete` verification against the exact
preserved tarball and dist-tag. Dry-run and read access cannot prove these
operations. Do not retire the original token before that acceptance and a
separate authorization to revoke it. Record the stage token's actual expiration
date in the maintainer's private release calendar and renew it before expiry.

## Official references checked on 2026-12-19

- [Current migration deadline: target 2027-02-28](https://blog.github.com/changelog/2026-12-14-npm-ending-bypass-2fa-direct-publishing-feb-28-2027-whats-next-ga/).
  Older access-token documentation still mentions January 2027.
- [Stage-only permissions](https://blog.github.com/changelog/2026-09-18-stage-only-npm-tokens-for-safer-automation/).
- [Staged publishing and website approval](https://docs.npmjs.com/staged-publishing/).
- [npm stage syntax, tags and 2FA](https://docs.npmjs.com/cli/v12/commands/npm-stage/).
- [Token creation](https://docs.npmjs.com/creating-and-viewing-access-tokens/).
- [2FA configuration](https://docs.npmjs.com/configuring-two-factor-authentication/).
- [Account recovery and security hold](https://docs.npmjs.com/recovering-your-2fa-enabled-account/).
- [npm configuration files](https://docs.npmjs.com/cli/v12/configuring-npm/npmrc/).
