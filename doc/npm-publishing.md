# Local npm staged publishing

The release has two phases: prepare and submit locally, then verify publication
after a maintainer approves on npmjs.com with 2FA. There is no approval
polling. The scripts never approve, reject, change account security, create Git
tags or GitHub releases. `do:all` no longer commits or pushes. Existing `git:*`
commands, including `git:all:npm:publish`, remain explicit operations requiring
separate authorization; the latter commits and pushes before staging.

## Requirements and account validation

Use npm >=11.15.0 and Node.js >=22.14.0, also satisfying the installed npm
CLI's own Node engine requirement. The audited npm 12.2.0 requires
`^22.22.2 || ^24.15.0 || >=26.0.0`; Node 26.12.1 is compatible. These are
release tool requirements, separate from the package's consumer engines.

Before creating a replacement token, sign in as `sergiolindau` on a physical
device with a usable security key/passkey. Confirm package write access, 2FA
enabled, an actual successful authentication challenge, and saved recovery
codes. An already-open session or CLI `whoami` alone does not validate 2FA.
Consider a second independent authenticator. Do not send passwords, tokens,
OTPs or recovery codes through chat, command arguments or screenshots. Using a
recovery code triggers a 72-hour security hold that prevents publishing and
token creation. Do not use recovery codes for routine approval.

The VM can upload with its token while the physical device approves directly on
npmjs.com, avoiding cross-device Bluetooth authentication in the VM. Review the
package/version/tag and artifact before approval. A successful protected token
creation validates an administrative challenge; approving an actual release
still needs separate validation and explicit authorization.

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

Select it only in the release PowerShell session, saving the previous
selection:

```powershell
$previousNpmUserconfig = $env:NPM_CONFIG_USERCONFIG
$env:NPM_CONFIG_USERCONFIG = Join-Path $env:USERPROFILE '.npmrc-stage'
$releaseSecret = Read-Host 'Stage-only npm token' -AsSecureString
$env:NPM_TOKEN = [System.Net.NetworkCredential]::new('', $releaseSecret).Password
Remove-Variable releaseSecret
```

The prompt keeps the value out of command history. The process environment is
still sensitive and inherited by child processes. Do not print it, run verbose
environment diagnostics, or persist the plaintext token using `setx`. For
persistence without another dependency, Windows PowerShell can store a
SecureString using `Export-Clixml` outside the checkout, protected with Windows
DPAPI for that user on that machine, then load it with `Import-Clixml` and
populate the session variable. Protect the file with user-only ACLs; this does
not protect against processes already running as that user. A password manager
already in use is also suitable. Keep the source token in a secure vault for
rotation/recovery, never in a versioned file.

After the session, clear the token and restore the previous userconfig:

```powershell
Remove-Item Env:NPM_TOKEN -ErrorAction SilentlyContinue
if ($null -ne $previousNpmUserconfig) {
    $env:NPM_CONFIG_USERCONFIG = $previousNpmUserconfig
} else {
    Remove-Item Env:NPM_CONFIG_USERCONFIG -ErrorAction SilentlyContinue
}
Remove-Variable previousNpmUserconfig
```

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
with the machine administrator if necessary. No persistent TLS or credential
change is made by the release scripts.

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
`release:stage` and ends in an explicit awaiting-approval state. Its zero exit
code means successful submission, not a publicly available version.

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

After approval, run:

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
