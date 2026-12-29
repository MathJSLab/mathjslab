/// <reference types="jest" />
import { spawnSync } from 'node:child_process';
import { basename, dirname, join, resolve } from 'node:path';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';

type ApiSection = { name: string; kind: string; source: string; documentation: string };
type ApiHeading = Omit<ApiSection, 'documentation'>;

// Only generated metadata starts an item; ordinary headings inside JSDoc do not.
const sections = (markdown: string): ApiSection[] => {
    const matches = [...markdown.matchAll(/^## ([^\r\n]+)\r?\n\r?\n- Kind: `([^`\r\n]+)`\r?\n- Source: `([^`\r\n]+)`\r?\n\r?\n/gm)];
    return matches.map((match, index) => ({
        name: match[1],
        kind: match[2],
        source: match[3],
        documentation: markdown.slice(match.index! + match[0].length, matches[index + 1]?.index ?? markdown.length).trim(),
    }));
};

const expectHeadings = (items: ApiSection[], expected: ApiHeading[]): void => {
    expect(items.map(({ name, kind, source }) => ({ name, kind, source }))).toEqual(expected);
};

describe('API reference public export selection', () => {
    const projectRoot = resolve(__dirname, '..', '..');
    const generator = join(projectRoot, 'script', 'generate-api-docs.ts');
    const runner = require.resolve('tsx/cli');
    const temporaryRoot = realpathSync(tmpdir());
    const prefix = 'mathjslab-api-reference-';
    const directories: string[] = [];

    afterAll(() => {
        for (const directory of directories) {
            const target = realpathSync(directory);
            if (dirname(target) !== temporaryRoot || !basename(target).startsWith(prefix)) throw new Error('Refusing to remove an unexpected fixture directory: ' + target);
            rmSync(target, { recursive: true, force: true });
        }
    });

    const runGenerator = (directory: string, check = false) =>
        spawnSync(process.execPath, [runner, generator, ...(check ? ['--check'] : [])], { cwd: directory, encoding: 'utf8', timeout: 20000, windowsHide: true });

    const generate = (sources: Record<string, string>): { directory: string; items: ApiSection[] } => {
        const directory = mkdtempSync(join(temporaryRoot, prefix));
        directories.push(directory);
        mkdirSync(join(directory, 'src'));
        const files = { 'lib-core.ts': 'export {};', 'lib.ts': 'export {};', 'runtime-contracts.ts': 'export {};', ...sources };
        for (const [name, content] of Object.entries(files)) writeFileSync(join(directory, 'src', name), content + '\n');
        const result = runGenerator(directory);
        expect({ error: result.error?.message, signal: result.signal, status: result.status, stderr: result.stderr }).toEqual({ error: undefined, signal: null, status: 0, stderr: '' });
        return { directory, items: sections(readFileSync(join(directory, 'doc', 'api-reference.md'), 'utf8')) };
    };

    it('selects individual identifiers from a grouped exported declaration', () => {
        const { items } = generate({
            'lib-core.ts': "export { SelectedOne, SelectedTwo } from './grouped';",
            'grouped.ts': 'export const HiddenOne = 1, SelectedOne = 2, HiddenTwo = 3, SelectedTwo = 4;',
        });
        expectHeadings(items, [
            { name: 'SelectedOne', kind: 'constant', source: 'src/grouped.ts' },
            { name: 'SelectedTwo', kind: 'constant', source: 'src/grouped.ts' },
        ]);
    });

    it('restricts functions, classes, interfaces and types to the named selection', () => {
        const { items } = generate({
            'lib-core.ts': "export { SelectedClass, SelectedFunction, type SelectedInterface, type SelectedType } from './declarations';",
            'declarations.ts': `
                export class HiddenClass {}
                export class SelectedClass {}
                export function HiddenFunction() { return 1; }
                /** SELECTED_FUNCTION_DOC
                 * ## A usage note
                 */
                export function SelectedFunction() { return 2; }
                export interface HiddenInterface { hidden: number; }
                export interface SelectedInterface { selected: number; }
                export type HiddenType = string;
                export type SelectedType = number;
            `,
        });
        expectHeadings(items, [
            { name: 'SelectedClass', kind: 'class', source: 'src/declarations.ts' },
            { name: 'SelectedFunction', kind: 'function', source: 'src/declarations.ts' },
            { name: 'SelectedInterface', kind: 'interface', source: 'src/declarations.ts' },
            { name: 'SelectedType', kind: 'type', source: 'src/declarations.ts' },
        ]);
        expect(items.find((item) => item.name === 'SelectedFunction')?.documentation).toContain('## A usage note');
    });

    it('excludes unselected local exports for variables and functions', () => {
        const { items } = generate({
            'lib-core.ts': "export { SelectedLocalFunction, SelectedLocalVariable } from './locals';",
            'locals.ts': `
                const SelectedLocalVariable = 1;
                const HiddenLocalVariable = 2;
                function SelectedLocalFunction() { return 3; }
                function HiddenLocalFunction() { return 4; }
                export { SelectedLocalVariable, HiddenLocalVariable, SelectedLocalFunction, HiddenLocalFunction };
            `,
        });
        expectHeadings(items, [
            { name: 'SelectedLocalFunction', kind: 'function', source: 'src/locals.ts' },
            { name: 'SelectedLocalVariable', kind: 'constant', source: 'src/locals.ts' },
        ]);
    });

    it('treats an empty named export list as an empty selection', () => {
        const { items } = generate({
            'lib-core.ts': "export {} from './empty';",
            'empty.ts': 'export const HiddenValue = 1; export function HiddenFunction() { return 2; }',
        });
        expectHeadings(items, []);
    });

    it('retains direct and local exports for export star while excluding private declarations', () => {
        const { directory, items } = generate({
            'lib-core.ts': "export * from './open';",
            'open.ts': `
                export const PublicDirectValue = 1;
                export function PublicDirectFunction() { return 2; }
                const PublicLocalValue = 3;
                function PublicLocalFunction() { return 4; }
                const PrivateValue = 5;
                function PrivateFunction() { return 6; }
                export { PublicLocalValue, PublicLocalFunction };
            `,
        });
        expectHeadings(items, [
            { name: 'PublicDirectFunction', kind: 'function', source: 'src/open.ts' },
            { name: 'PublicDirectValue', kind: 'constant', source: 'src/open.ts' },
            { name: 'PublicLocalFunction', kind: 'function', source: 'src/open.ts' },
            { name: 'PublicLocalValue', kind: 'constant', source: 'src/open.ts' },
        ]);
        const checked = runGenerator(directory, true);
        expect({ error: checked.error?.message, signal: checked.signal, status: checked.status, stderr: checked.stderr }).toEqual({ error: undefined, signal: null, status: 0, stderr: '' });
    });

    it('unites named selections of the same source across public barrels', () => {
        const { items } = generate({
            'lib-core.ts': "export { First } from './shared';",
            'lib.ts': "export { Second } from './shared';",
            'runtime-contracts.ts': "export { Third } from './shared';",
            'shared.ts': 'export const First = 1, Second = 2, Third = 3, Hidden = 4;',
        });
        expectHeadings(items, [
            { name: 'First', kind: 'constant', source: 'src/shared.ts' },
            { name: 'Second', kind: 'constant', source: 'src/shared.ts' },
            { name: 'Third', kind: 'constant', source: 'src/shared.ts' },
        ]);
    });

    it.each(['named-first', 'star-first'] as const)('keeps export star unrestricted when combined with named selection: %s', (order) => {
        const named = "export { Selected } from './combined';";
        const star = "export * from './combined';";
        const { items } = generate({
            'lib-core.ts': order === 'named-first' ? named : star,
            'lib.ts': order === 'named-first' ? star : named,
            'combined.ts': 'export const Other = 1, Selected = 2; const PrivateValue = 3;',
        });
        expectHeadings(items, [
            { name: 'Other', kind: 'constant', source: 'src/combined.ts' },
            { name: 'Selected', kind: 'constant', source: 'src/combined.ts' },
        ]);
    });

    it('resolves selected local aliases to their declaration targets instead of private homonyms', () => {
        const { items } = generate({
            'lib-core.ts': "export { PublishedVariable, PublishedFunction, type PublishedType } from './aliases';",
            'aliases.ts': `
                /** SELECTED_VARIABLE_TARGET_DOC */
                const SelectedVariableTarget = 1;
                /** PRIVATE_VARIABLE_COLLISION_DOC */
                const PublishedVariable = 2;
                /** SELECTED_FUNCTION_TARGET_DOC */
                function SelectedFunctionTarget() { return 3; }
                /** PRIVATE_FUNCTION_COLLISION_DOC */
                function PublishedFunction() { return 4; }
                /** SELECTED_TYPE_TARGET_DOC */
                type SelectedTypeTarget = { selected: number };
                /** PRIVATE_TYPE_COLLISION_DOC */
                type PublishedType = { hidden: number };
                export { SelectedVariableTarget as PublishedVariable, SelectedFunctionTarget as PublishedFunction };
                export type { SelectedTypeTarget as PublishedType };
            `,
        });
        expectHeadings(items, [
            { name: 'SelectedFunctionTarget', kind: 'function', source: 'src/aliases.ts' },
            { name: 'SelectedTypeTarget', kind: 'type', source: 'src/aliases.ts' },
            { name: 'SelectedVariableTarget', kind: 'constant', source: 'src/aliases.ts' },
        ]);
        expect(items.map((item) => item.documentation)).toEqual(['SELECTED_FUNCTION_TARGET_DOC', 'SELECTED_TYPE_TARGET_DOC', 'SELECTED_VARIABLE_TARGET_DOC']);
    });

    it('keeps the real reference and formatter sections limited to their selected declaration targets', () => {
        const directory = mkdtempSync(join(temporaryRoot, prefix));
        directories.push(directory);
        cpSync(join(projectRoot, 'src'), join(directory, 'src'), { recursive: true });
        const result = runGenerator(directory);
        expect({ error: result.error?.message, signal: result.signal, status: result.status, stderr: result.stderr }).toEqual({ error: undefined, signal: null, status: 0, stderr: '' });
        const items = sections(readFileSync(join(directory, 'doc', 'api-reference.md'), 'utf8'));
        expectHeadings(
            items.filter((item) => item.source === 'src/ArrayReference.ts'),
            [
                { name: 'MatrixRef', kind: 'type', source: 'src/ArrayReference.ts' },
                { name: 'VectorRef', kind: 'type', source: 'src/ArrayReference.ts' },
            ],
        );
        for (const name of ['matrixRef', 'vectorRef', 'vectorSegment', 'vectorMap', 'vectorValues', 'reverseVector']) expect(items.map((item) => item.name)).not.toContain(name);
        const formatters = items.filter((item) => item.source === 'src/MathML.ts');
        expectHeadings(formatters, [
            { name: 'FormatFunctionUnion', kind: 'type', source: 'src/MathML.ts' },
            { name: 'FormatRegistryUnion', kind: 'type', source: 'src/MathML.ts' },
            { name: 'KeyOfFormatRegistryUnion', kind: 'type', source: 'src/MathML.ts' },
            { name: 'MathML', kind: 'class', source: 'src/MathML.ts' },
        ]);
        expect(formatters.slice(0, 3).map((item) => item.documentation.replace(/\s+/g, ' '))).toEqual([
            'Union of all function signatures and generic MathML formatting function signature.',
            'Union of format functions registry and generic format functions registry.',
            'Keys of union of format functions registry and generic format functions registry.',
        ]);
    });
});
