/// <reference types="jest" />
import { spawnSync } from 'node:child_process';
import { basename, dirname, join, resolve } from 'node:path';
import { mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as ts from 'typescript';

type Scenario = { name: string; first: string; second: string; cyclic: boolean };
const valueImport = "import { b } from './b'; void b;";
const scenarios: Scenario[] = [
    { name: 'detects value-import cycles', first: valueImport, second: "import { a } from './a'; void a;", cyclic: true },
    { name: 'filters explicit type-import declarations', first: valueImport, second: "import type { A } from './a'; export type Ref = A;", cyclic: false },
    { name: 'filters imports whose named specifiers are all types', first: valueImport, second: "import { type A } from './a'; export type Ref = A;", cyclic: false },
    { name: 'retains mixed value and type imports', first: valueImport, second: "import { a, type A } from './a'; void a; export type Ref = A;", cyclic: true },
    { name: 'retains unmarked imports used only in type positions', first: valueImport, second: "import { A } from './a'; export type Ref = A;", cyclic: true },
    { name: 'retains side-effect imports', first: valueImport, second: "import './a';", cyclic: true },
    { name: 'retains imports with empty specifier lists', first: valueImport, second: "import {} from './a';", cyclic: true },
    { name: 'filters explicit type reexports', first: "export { b } from './b';", second: "export type { A } from './a';", cyclic: false },
    { name: 'filters reexports whose named specifiers are all types', first: "export { b } from './b';", second: "export { type A } from './a';", cyclic: false },
    { name: 'filters type-only star reexports', first: "export { b } from './b';", second: "export type * from './a';", cyclic: false },
    { name: 'retains value reexports', first: "export { b } from './b';", second: "export { a } from './a';", cyclic: true },
    { name: 'retains mixed value and type reexports', first: "export { b } from './b';", second: "export { a, type A } from './a';", cyclic: true },
    { name: 'retains reexports with empty specifier lists', first: valueImport, second: "export {} from './a';", cyclic: true },
    { name: 'retains literal dynamic imports', first: "const delayed = import('./b'); void delayed;", second: "import { a } from './a'; void a;", cyclic: true },
    { name: 'filters imports in type annotations', first: valueImport, second: "export type Ref = import('./a').A;", cyclic: false },
];

describe('Madge dependency policy', () => {
    const projectRoot = resolve(__dirname, '..', '..');
    const cli = join(projectRoot, 'node_modules', 'madge', 'bin', 'cli.js');
    const prefix = 'mathjslab-madge-policy-';
    const temporaryRoot = realpathSync(tmpdir());
    const directories: string[] = [];

    afterAll(() => {
        for (const directory of directories) {
            const target = realpathSync(directory);
            if (dirname(target) !== temporaryRoot || !basename(target).startsWith(prefix)) throw new Error('Refusing to remove an unexpected fixture directory: ' + target);
            rmSync(target, { recursive: true, force: true });
        }
    });

    const runCLI = (directory: string, extension: string, circular: boolean) =>
        spawnSync(process.execPath, [cli, '--extensions', extension, '--json', '--no-spinner', '--no-color', '--warning', ...(circular ? ['--circular'] : []), directory], {
            cwd: projectRoot,
            encoding: 'utf8',
            timeout: 15000,
        });

    describe.each(['ts', 'tsx'] as const)('%s files through the project CLI configuration', (extension) => {
        it.each(scenarios)(
            '$name',
            (scenario) => {
                const directory = mkdtempSync(join(temporaryRoot, prefix));
                directories.push(directory);
                const jsx = extension === 'tsx' ? '\nexport const view = <span />;' : '';
                writeFileSync(join(directory, 'a.' + extension), scenario.first + '\nexport const a = 1; export type A = { value: number };' + jsx);
                writeFileSync(
                    join(directory, 'b.' + extension),
                    scenario.second + "\nimport { witness } from './witness'; void witness;\nexport const b = 2; export type B = { value: number };" + jsx,
                );
                writeFileSync(join(directory, 'witness.' + extension), 'export const witness = 3;');

                // Invoke the actual CLI from the project root: no options are
                // injected through the API to bypass .madgerc discovery.
                const graphResult = runCLI(directory, extension, false);
                expect(graphResult.error).toBeUndefined();
                expect(graphResult.signal).toBeNull();
                expect(graphResult.status).toBe(0);
                expect(graphResult.stderr).not.toMatch(/skipped|could not resolve|syntaxerror/i);
                const graph = JSON.parse(graphResult.stdout);
                // A parser failure can look like an empty dependency list. The
                // value edge to witness must survive type filtering in b.
                expect(graph).toEqual({
                    ['a.' + extension]: ['b.' + extension],
                    ['b.' + extension]: scenario.cyclic ? ['a.' + extension, 'witness.' + extension] : ['witness.' + extension],
                    ['witness.' + extension]: [],
                });
                const cycleResult = runCLI(directory, extension, true);
                expect(cycleResult.error).toBeUndefined();
                expect(cycleResult.signal).toBeNull();
                expect(cycleResult.status).toBe(scenario.cyclic ? 1 : 0);
                expect(cycleResult.stderr).not.toMatch(/skipped|could not resolve|syntaxerror/i);
                // A nonzero exit from parser/configuration errors is not a cycle.
                const cycles: unknown = JSON.parse(cycleResult.stdout);
                expect(Array.isArray(cycles)).toBe(true);
                expect((cycles as string[][]).map((cycle) => cycle.slice().sort())).toEqual(scenario.cyclic ? [['a.' + extension, 'b.' + extension]] : []);
            },
            45000,
        );
    });

    it('restricts the project configuration to explicit TS and TSX type-edge filtering', () => {
        const configuration = JSON.parse(readFileSync(join(projectRoot, '.madgerc'), 'utf8'));
        expect(configuration).toEqual({ detectiveOptions: { ts: { skipTypeImports: true }, tsx: { skipTypeImports: true } } });
    });

    it('keeps effective compiler configurations compatible with filtering named type specifiers', () => {
        const configurations = readdirSync(projectRoot).filter((file) => /^tsconfig.*\.json$/.test(file));
        expect(configurations.length).toBeGreaterThan(0);
        for (const file of configurations) {
            const path = join(projectRoot, file);
            const loaded = ts.readConfigFile(path, ts.sys.readFile);
            expect(loaded.error).toBeUndefined();
            const parsed = ts.parseJsonConfigFileContent(loaded.config, ts.sys, projectRoot);
            expect(parsed.errors).toEqual([]);
            // With verbatimModuleSyntax, all-named-type declarations can retain
            // module evaluation as empty imports/exports. Revisit the policy first.
            expect({ file, verbatimModuleSyntax: parsed.options.verbatimModuleSyntax ?? false }).toEqual({ file, verbatimModuleSyntax: false });
        }
    });
});
