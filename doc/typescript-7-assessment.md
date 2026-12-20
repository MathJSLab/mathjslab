# TypeScript 7 compatibility assessment

This is the historical assessment preceding the authorized implementation. See
[the current dual-compiler toolchain](typescript-toolchain.md) for its
configuration, update policy and validation record.

Assessed on 2026-12-20 before continuing the prepared 2.11.0 release. No
production dependencies, build helpers, bundles or preserved release artifacts
were changed by this investigation. Probes live in the ignored directory
`test-results/typescript-7-assessment/` and use a separate npm installation
without credentials or install scripts.

## Conclusion

TypeScript **7.1.2** is the current stable npm release. TypeScript 7.1 added a
programmatic compiler API, so the absence of an API in 7.0 is no longer an
absolute blocker. However, the new API does not implement the classic package
interface. Replacing the project's `typescript` alias directly with `^7.1.2`
would break the current tooling.

Keep TypeScript 6 for existing API consumers. A separate native TypeScript 7
alias is a possible staged migration, not a validated complete replacement.
Moving webpack to `ts-loader` 10 also requires explicitly selecting the native
compiler; installing 10 while leaving its default compiler pointed at the
TypeScript 6 alias reproduces the preparation failure.

## Why the compatibility alias exists

Git commit `c0f4e4a` (2026-09-26, release 2.6.0) replaced `typescript: ^6.0.3`
with `typescript: npm:@typescript/typescript6@^6.0.2`. The commit does not
enumerate every historical reason for the decision, so the observations below
reconstruct current technical requirements rather than the original discussion.

Microsoft's TypeScript 7.0 announcement documents the same alias strategy for
tools that require the classic API. The wrapper `@typescript/typescript6`
currently has version 6.0.2 and depends on
`@typescript/old: npm:typescript@^6`. In this installation, its exported API
and `tsc6` report **6.0.3**. Thus the declaration selects the compatibility
package and major series, rather than pinning every underlying compiler byte to
6.0.2.

Actual project dependencies on the classic API include:

- `script/helper/buildKeyTable.ts`: `createSourceFile`, `ScriptTarget`, node
  guards and traversal; produces the three complex-number key tables.
- `script/generate-api-docs.ts`: AST traversal, declaration inspection,
  modifiers and JSDoc/comment extraction.
- `script/normalize-declaration-imports.mjs`: AST inspection and source offsets
  for rewriting relative declaration imports.
- `script/validate-installed-package.mjs`: explicitly runs
  `node_modules/typescript/bin/tsc6` for consumer declaration checks.
- Jest/ts-jest, ESLint's TypeScript parser, ts-node and the current webpack
  loader: integrations that still load the classic compiler interface.

The key-table helper is synchronized from `MathJSLab/.github` by
`copy.repo.config.json`. A local migration of that helper alone would be
overwritten by the next shared-file synchronization. Any eventual migration
must coordinate its shared source; this investigation did not modify that other
repository.

## Current upstream dependency constraints

Versions and peer ranges were fetched directly from the public npm registry at
2026-12-20T15:46:59.920Z and saved in `registry-metadata.json`.

| Dependency                  | Latest  | Relevant constraint or behavior                                                                        |
| --------------------------- | ------- | ------------------------------------------------------------------------------------------------------ |
| `typescript`                | 7.1.2   | New native API through subpaths such as `/sync` and `/ast`; root exports version information           |
| `@typescript/typescript6`   | 6.0.2   | Classic compatibility API; underlying compiler here is 6.0.3                                           |
| `ts-loader`                 | 10.0.0  | Requires TypeScript `>=7.1.2` or an accepted 7.2 prerelease; uses the new `/sync` API                  |
| `ts-jest`                   | 29.4.15 | TypeScript peer `>=4.3 <7`; default compiler is `typescript`                                           |
| `@typescript-eslint/parser` | 8.76.0  | TypeScript peer `>=4.8.4 <6.1.0`                                                                       |
| `typedoc`                   | 0.28.20 | TypeScript peers stop at `6.0.x`; project documentation currently uses its own generator               |
| `ts-node`                   | 10.9.2  | Broad peer `>=2.7` does not prove native API compatibility; implementation loads the classic interface |

typescript-eslint has experimental native backends, but its documented setup
still needs classic TypeScript alongside the native compiler. The ts-jest
side-by-side guide is marked **Next** and dated before the stable 7.1 release;
the current published peer range and implementation remain the decisive
evidence that the installed transformer cannot replace its compiler with 7.1.2.
No peer-dependency checks were bypassed.

## Isolated verification

Only the probe directory installed TypeScript 7.1.2 and its Windows native
binary. The root dependency installation and lockfile were left intact.

| Probe                                            | Result                                                                           |
| ------------------------------------------------ | -------------------------------------------------------------------------------- |
| Native CLI version                               | 7.1.2                                                                            |
| Old root `createSourceFile` import               | Missing, as expected; direct substitution is incompatible                        |
| Adapted key extraction, `ComplexConfig`          | Same 9 keys, in the same order                                                   |
| Adapted key extraction, `ComplexInterface`       | Same 7 keys, in the same order                                                   |
| Adapted key extraction, `ComplexInterfaceStatic` | Same 170 keys, in the same order                                                 |
| Extra interface/type-alias fixture               | Same treatment of quoted properties, interface methods and type-alias properties |
| `tsconfig.types.es2022.json --noEmit`            | Passed with 7.1.2                                                                |
| `tsconfig.cjs.es2015.json --noEmit`              | Passed with 7.1.2                                                                |
| `tsconfig.json --noEmit`                         | Both 6.0.3 and 7.1.2 report the same TS2353 at `webpack.config.ts:313`           |

The key-extraction probe uses `API` from `typescript/sync`, obtains a retained
source file with `api.createSourceFile`, traverses nodes with
`node.forEachChild` and uses guards from `typescript/ast`. The guards are named
`isPropertySignatureDeclaration` and `isMethodSignatureDeclaration`, replacing
the classic `isPropertySignature` and `isMethodSignature`. Both the retained
source lease and API instance are explicitly disposed. This demonstrates
functional feasibility, not a completed production migration.

The general type-check diagnostic says `outputModule` does not exist on
webpack's `Experiments` type. It is a current baseline issue with the updated
webpack declarations, not a regression unique to TypeScript 7. Production
declaration compilation excludes `webpack.config.ts`, explaining why the
previous preparation passed that narrower gate. No unrelated configuration fix
was folded into this investigation.

These probes do not replace declaration emission, all webpack bundles, Jest,
lint or installed-consumer validation under a migrated dependency layout.

## Recommended migration boundary

1. Retain the current compatibility alias for the existing tools and helpers.
2. If adopting native compilation now, add a separate alias such as
   `@typescript/native: npm:typescript@^7.1.2`. Resolve compiler commands
   explicitly and verify their versions; a global `tsc` is not a reliable
   substitute for the project's compiler.
3. Update `ts-loader` to 10 only with an explicit native `compiler` selection
   in every webpack path, including `script/prepare-consumer-gate.mjs`.
   Reevaluate the temporary updater rejection only after this layout passes.
4. Resolve the existing general type-check diagnostic and rerun type,
   declaration, build, lint, Jest and installed-consumer gates. Keep the
   TypeScript 6 consumer check if supporting those consumers remains intended.
5. Treat removal of TypeScript 6 as a later migration: it requires changes to
   the three AST utilities, shared-helper synchronization and tool support.

The prepared 2.11.0 tarball must not be reused to represent a changed build
toolchain. If migration is chosen, prepare and validate a deliberate new local
artifact before any upload. No staging, publication or Git write was performed.

## Official references

- [TypeScript 7.0 announcement and compatibility aliases](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/)
- [TypeScript 7.1 announcement and new API](https://devblogs.microsoft.com/typescript/announcing-typescript-7-1/)
- [Current TypeScript registry metadata](https://registry.npmjs.org/typescript/latest)
- [Classic compiler API documentation](https://github.com/microsoft/TypeScript/wiki/Using-the-Compiler-API)
- [ts-jest side-by-side guide (Next)](https://kulshekhar.github.io/ts-jest/docs/next/guides/typescript-7)
- [typescript-eslint supported dependency versions](https://typescript-eslint.io/users/dependency-versions/)
- [typescript-eslint parser and experimental backends](https://typescript-eslint.io/packages/parser/)
- [ts-loader upstream documentation](https://github.com/TypeStrong/ts-loader)
