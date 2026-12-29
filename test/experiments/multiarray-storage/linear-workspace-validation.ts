import { MultiArrayStorage } from '../../../src/MultiArrayStorage';
import type { VectorRef } from '../../../src/ArrayReference';
import { presentationRows } from '../../helpers/ArrayStorage';
import { CallFrame } from '../../../src/CallFrame';
import { CharString } from '../../../src/CharString';
import { Complex, type ComplexType } from '../../../src/Complex';
import { MultiArray, type ElementType } from '../../../src/MultiArray';
import { RuntimeValue } from '../../../src/RuntimeValue';
import { RuntimeValueCodec } from '../../../src/RuntimeValueCodec';
import { Scope } from '../../../src/Scope';
import { Structure } from '../../../src/Structure';
import { shapes, withBackend } from './experiment';
import { create, exportRows } from './layouts';
import { runClosedWorkspace, type LinearValue, type LinearWorkspace, type MatrixRegion } from './linear-workspace';

// Browser-safe validation; node:test only wraps these same cases. Engine imports
// provide semantic oracles; alternate layouts remain isolated from production.
function signature(value: unknown): string {
    return JSON.stringify(value, (_key, item) => {
        if (ArrayBuffer.isView(item)) return { typed: item.constructor.name, bytes: Array.from(new Uint8Array(item.buffer, item.byteOffset, item.byteLength)) };
        if (typeof item === 'number' && (!Number.isFinite(item) || Object.is(item, -0))) return { number: Object.is(item, -0) ? '-0' : String(item) };
        return item;
    });
}

class Checks {
    public count = 0;
    public same(actual: unknown, expected: unknown): void {
        this.count++;
        if (actual !== expected) throw new Error(`Identity/value mismatch: ${String(actual)} versus ${String(expected)}`);
    }
    public equal(actual: unknown, expected: unknown): void {
        this.count++;
        if (signature(actual) !== signature(expected)) throw new Error(`Content mismatch: ${signature(actual)} versus ${signature(expected)}`);
    }
    public throws(action: () => unknown, expected: string | unknown): void {
        this.count++;
        let caught = false;
        try {
            action();
        } catch (error) {
            caught = true;
            if (typeof expected === 'string') {
                if (!(error instanceof Error) || !error.message.includes(expected)) throw error;
            } else if (error !== expected) throw new Error('Exception identity changed.');
        }
        if (!caught) throw new Error('Expected an exception.');
    }
}

type Case = { name: string; run: (_check: Checks) => void | Promise<void> };
const references = { kind: 'references' } as const;
const text = (value: ElementType): string => {
    if (!Complex.isInstanceOf(value)) throw new TypeError('Expected a numeric fixture.');
    return `${value.re.toString()},${value.im.toString()},${value.type}`;
};

export const workspaceCases: Case[] = [
    {
        name: 'literal pages publish as legacy stacked rows, not as column-major wire order',
        run(check) {
            const expected = [
                [1, 3, 5],
                [2, 4, 6],
                [7, 9, 11],
                [8, 10, 12],
            ];
            const result = runClosedWorkspace((workspace) => {
                const input = workspace.importRows([2, 3, 2], expected, references);
                check.equal(
                    Array.from({ length: input.length }, (_, i) => workspace.get(input, i)),
                    [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
                );
                return workspace.publishRows(input);
            });
            check.equal(result.value, expected);
            check.same(result.value === expected, false);
            check.same(result.value[0] === expected[0], false);
            check.equal(result.counts, { rowImports: 1, importedSlots: 12, copyCalls: 0, linearAllocations: 1, rowPublications: 1, publishedSlots: 12 });
        },
    },
    ...shapes.map((shape): Case => ({
        name: `private shape, reference order and empty publication: ${shape.join('x')}`,
        run(check) {
            const dimensions = shape.slice();
            const source = exportRows(create('rows', shape, (i) => ({ id: i + 1 })));
            runClosedWorkspace((workspace) => {
                const value = workspace.importRows(dimensions, source, references);
                dimensions[0] = 999;
                check.equal(value.dimensions, shape);
                check.same(Object.isFrozen(value), true);
                check.same(Object.isFrozen(value.dimensions), true);
                check.same('array' in value, false);
                check.same(value instanceof MultiArray, false);
                for (let i = 0; i < value.length; i++) check.same(workspace.get(value, i).id, i + 1);
                const rows = workspace.publishRows(value);
                check.equal(rows, source);
                rows.forEach((row, r) => {
                    check.same(row === source[r], false);
                    row.forEach((element, c) => check.same(element, source[r][c]));
                });
                check.throws(() => workspace.get(value, 0), 'published');
            });
        },
    })),
    {
        name: 'reference snapshots detach positions but preserve mutable payload aliases',
        run(check) {
            const first = { value: 1 };
            const second = { value: 3 };
            const rows = [
                [first, second],
                [{ value: 2 }, { value: 4 }],
            ];
            const outer = rows;
            const retained = rows[0];
            runClosedWorkspace((workspace) => {
                const input = workspace.importRows([2, 2], rows, references);
                retained[0] = { value: 99 };
                rows[1] = [{ value: 88 }, { value: 77 }];
                check.same(workspace.get(input, 0), first);
                check.same(workspace.get(input, 1).value, 2);
                second.value = 30;
                check.same(workspace.get(input, 2).value, 30);
                check.throws(() => workspace.set(input, 0, { value: 0 }), 'read-only positions');
                check.throws(() => workspace.setAt(workspace.matrix(input), 0, 0, { value: 0 }), 'read-only positions');
                check.same(rows, outer);
                check.same(rows[0], retained);
            });
        },
    },
    {
        name: 'copy protocol runs once per slot in legacy row order, preserving its ownership semantics',
        run(check) {
            const rows = [
                [1, 3, 5],
                [2, 4, 6],
                [7, 9, 11],
                [8, 10, 12],
            ].map((row) => row.map((id) => ({ id })));
            const calls: number[] = [];
            runClosedWorkspace((workspace) => {
                const value = workspace.importRows([2, 3, 2], rows, {
                    kind: 'copy-values',
                    copy: (source) => {
                        calls.push(source.id);
                        return { ...source };
                    },
                });
                check.equal(calls, [1, 3, 5, 2, 4, 6, 7, 9, 11, 8, 10, 12]);
                check.same(workspace.get(value, 0) === rows[0][0], false);
                workspace.get(value, 0).id = 99;
                check.same(rows[0][0].id, 1);
                workspace.set(value, 1, { id: 20 });
                check.same(workspace.get(value, 1).id, 20);
                check.same(workspace.counts().copyCalls, 12);
            });
            const shared = { value: 1 };
            runClosedWorkspace((workspace) => {
                const value = workspace.importRows([1, 1], [[shared]], { kind: 'copy-values', copy: RuntimeValue.copy });
                check.same(workspace.get(value, 0), shared);
                // copy() is a protocol, not a promise of recursive independence.
            });
        },
    },
    {
        name: 'separate computation regions reimport public mutations without a persistent cache',
        run(check) {
            const rows = [
                [1, 3],
                [2, 4],
            ];
            const read = () => runClosedWorkspace((workspace) => workspace.publishRows(workspace.importRows([2, 2], rows, references)));
            const first = read();
            rows[0][0] = 99;
            const second = read();
            check.same(first.value[0][0], 1);
            check.same(second.value[0][0], 99);
            check.same(first.counts.rowImports, 1);
            check.same(second.counts.rowImports, 1);
        },
    },
    {
        name: 'shared canonical storage and live callbacks are counterexamples to snapshot eligibility',
        run(check) {
            const shared = [Complex.one()];
            const source = new MultiArray([2, 1]);
            source.array = [shared[0], shared[0]];
            const alias = new MultiArray([2, 1]);
            alias.array = source.array;
            runClosedWorkspace((workspace) => {
                const snapshot = workspace.importRows(source.dimension, presentationRows(source), references);
                const seen: number[] = [];
                MultiArray.rawMap(source, (value: ElementType, _index: number, row: VectorRef<ElementType>) => {
                    const replacement = Complex.create(Complex.realToNumber(value as ComplexType) + 1);
                    row.data.fill(replacement);
                    seen.push(Complex.realToNumber(replacement));
                    return replacement;
                });
                check.equal(seen, [2, 3]);
                check.same(source.array[0], source.array[1]);
                check.same(alias.array, source.array);
                check.same(Complex.realToNumber(alias.array[MultiArrayStorage.rowColumnIndex(alias.dimension, 1, 0)] as ComplexType), 3);
                check.equal(
                    [workspace.get(snapshot, 0), workspace.get(snapshot, 1)].map((value) => Complex.realToNumber(value as ComplexType)),
                    [1, 1],
                );
            });
        },
    },
    {
        name: 'structural admission rejects holes, accessors and inconsistent rows without normalizing public data',
        run(check) {
            const sparse = [[1, 2]];
            delete sparse[0][1];
            const outerHole = new Array<number[]>(1);
            let getterCalls = 0;
            const accessor = [[1, 2]];
            Object.defineProperty(accessor[0], '1', {
                get: () => {
                    getterCalls++;
                    return 2;
                },
                configurable: true,
            });
            runClosedWorkspace((workspace) => {
                for (const rows of [sparse, outerHole, accessor]) check.throws(() => workspace.importRows([1, 2], rows, references), 'dense own data slots');
                check.throws(() => workspace.importRows([2, 2], [[1, 2]], references), 'disagrees');
                check.throws(() => workspace.importRows([1, 2], [[1]], references), 'rectangular');
                check.same(getterCalls, 0);
                check.same(1 in sparse[0], false);
                check.same(workspace.counts().rowImports, 0);
                const explicit = workspace.importRows([1, 2], [[undefined, null]], references);
                check.equal(workspace.publishRows(explicit), [[undefined, null]]);
            });
            const divergent = new MultiArray([2, 3, 0]);
            MultiArray.fromFlatArray(divergent, []);
            check.same(MultiArray.linearLength(divergent), 6);
            runClosedWorkspace((workspace) => check.throws(() => workspace.importRows(divergent.dimension, presentationRows(divergent), references), 'disagrees'));
            check.same(MultiArray.linearLength(divergent), 6);
        },
    },
    {
        name: 'reflection is not a detector for proxies or external effects',
        run(check) {
            let descriptorReads = 0;
            const row = new Proxy([1, 2], {
                getOwnPropertyDescriptor(target, key) {
                    descriptorReads++;
                    return Reflect.getOwnPropertyDescriptor(target, key);
                },
            });
            runClosedWorkspace((workspace) => {
                const value = workspace.importRows([1, 2], [row], references);
                check.same(workspace.get(value, 1), 2);
            });
            check.same(descriptorReads > 0, true);
        },
    },
    {
        name: 'offsets, nested sections and positive increments retain the parent leading dimension',
        run(check) {
            const result = runClosedWorkspace((workspace) => {
                const value = workspace.allocate([5, 6, 2], (i) => i + 1);
                const page = workspace.matrix(value, 1);
                const block = workspace.section(page, 1, 2, 2, 3);
                check.equal([block.offset, block.rowStride, block.columnStride], [41, 1, 5]);
                check.same(workspace.getAt(block, 1, 1), 48);
                const nested = workspace.section(block, 0, 0, 1, 2, 1, 2);
                check.equal([nested.offset, nested.columnStride], [41, 10]);
                check.equal([workspace.getAt(nested, 0, 0), workspace.getAt(nested, 0, 1)], [42, 52]);
                const strided = workspace.section(page, 0, 1, 3, 2, 2, 2);
                check.equal(
                    Array.from({ length: 2 }, (_, c) => Array.from({ length: 3 }, (_, r) => workspace.getAt(strided, r, c))),
                    [
                        [36, 38, 40],
                        [46, 48, 50],
                    ],
                );
                workspace.setAt(block, 1, 1, 999);
                check.same(workspace.getAt(page, 2, 3), 999);
                check.same(workspace.get(value, 47), 999);
                check.throws(() => workspace.getAt(block, 2, 0), 'outside');
                check.throws(() => workspace.section(block, 0, 0, 2, 2, 0), 'positive');
                check.throws(() => workspace.section(page, 4, 0, 2, 1), 'outside');
                const empty = workspace.section(page, 5, 6, 0, 0);
                check.throws(() => workspace.getAt(empty, 0, 0), 'outside');
                check.same(workspace.counts().rowImports, 0);
                check.same(workspace.counts().rowPublications, 0);
                return workspace.publishRows(value);
            });
            check.same(result.value[7][3], 999);
            check.same(result.counts.linearAllocations, 1);
            check.same(result.counts.rowPublications, 1);
        },
    },
    {
        name: 'two private transforms reuse handles with one import and one publication',
        run(check) {
            const source = [
                [1, 3, 5],
                [2, 4, 6],
                [7, 9, 11],
                [8, 10, 12],
            ];
            const result = runClosedWorkspace((workspace) => {
                const input = workspace.importRows([2, 3, 2], source, references);
                const first = workspace.allocate(input.dimensions, (i) => workspace.get(input, i) + 10);
                const second = workspace.allocate(input.dimensions, (i) => workspace.get(first, i) * 2);
                return workspace.publishRows(second);
            });
            check.equal(
                result.value,
                source.map((row) => row.map((value) => (value + 10) * 2)),
            );
            check.equal(result.counts, { rowImports: 1, importedSlots: 12, copyCalls: 0, linearAllocations: 3, rowPublications: 1, publishedSlots: 12 });
        },
    },
    {
        name: 'publication retires the owner and every view while exposing ordinary mutable rows',
        run(check) {
            runClosedWorkspace((workspace) => {
                const owner = workspace.allocate([2, 2], (i) => ({ value: i + 1 }));
                const region = workspace.matrix(owner);
                const payload = workspace.get(owner, 0);
                const published = workspace.publishRows(owner);
                check.same(Array.isArray(published), true);
                check.same(published.every(Array.isArray), true);
                check.same(published[0][0], payload);
                published[0][0] = { value: 99 };
                published.reverse();
                check.equal(
                    published.map((row) => row.map((element) => element.value)),
                    [
                        [2, 4],
                        [99, 3],
                    ],
                );
                check.throws(() => workspace.get(owner, 0), 'published');
                check.throws(() => workspace.setAt(region, 0, 0, { value: 0 }), 'published');
                check.throws(() => workspace.publishRows(owner), 'published');
            });
        },
    },
    {
        name: 'foreign and forged capabilities are rejected without touching either workspace',
        run(check) {
            runClosedWorkspace((left) => {
                const owner = left.allocate([2, 2], (i) => i);
                const region = left.matrix(owner);
                runClosedWorkspace((right) => {
                    const own = right.allocate([2, 2], (i) => i);
                    check.throws(() => right.get(owner, 0), 'does not belong');
                    check.throws(() => right.getAt(region, 0, 0), 'does not belong');
                    check.throws(() => right.get({ dimensions: [2, 2], length: 4 }, 0), 'does not belong');
                    check.throws(() => right.getAt({ ...region, owner: own }, 0, 0), 'does not belong');
                });
                check.same(left.getAt(region, 1, 1), 3);
            });
        },
    },
    {
        name: 'return, explicit close and exceptions invalidate escaped handles and views',
        run(check) {
            let escaped!: LinearWorkspace;
            let owner!: LinearValue<number>;
            let region!: MatrixRegion<number>;
            runClosedWorkspace((workspace) => {
                escaped = workspace;
                owner = workspace.allocate([1, 1], () => 1);
                region = workspace.matrix(owner);
            });
            check.throws(() => escaped.get(owner, 0), 'closed');
            check.throws(() => escaped.getAt(region, 0, 0), 'closed');
            check.throws(() => escaped.importRows([1, 1], [[1]], references), 'closed');
            const failure = new Error('original failure');
            check.throws(
                () =>
                    runClosedWorkspace((workspace) => {
                        escaped = workspace;
                        owner = workspace.allocate([1, 1], () => 1);
                        throw failure;
                    }),
                failure,
            );
            check.throws(() => escaped.get(owner, 0), 'closed');
            runClosedWorkspace((workspace) => {
                workspace.close();
                check.throws(() => workspace.allocate([1, 1], () => 1), 'closed');
            });
            check.throws(() => runClosedWorkspace(() => Promise.resolve(1)), 'synchronous');
            check.throws(() => runClosedWorkspace(() => [1][Symbol.iterator]()), 'synchronous');
        },
    },
    {
        name: 'copy failures preserve exception identity and side effects without replay or automatic writeback',
        run(check) {
            const rows = [
                [{ id: 1 }, { id: 3 }],
                [{ id: 2 }, { id: 4 }],
            ];
            const failure = new Error('copy failed');
            const trace: number[] = [];
            let escaped!: LinearWorkspace;
            check.throws(
                () =>
                    runClosedWorkspace((workspace) => {
                        escaped = workspace;
                        workspace.importRows([2, 2], rows, {
                            kind: 'copy-values',
                            copy: (value) => {
                                trace.push(value.id);
                                if (value.id === 2) throw failure;
                                return { ...value };
                            },
                        });
                    }),
                failure,
            );
            check.equal(trace, [1, 3, 2]);
            check.equal(
                rows.map((row) => row.map((value) => value.id)),
                [
                    [1, 3],
                    [2, 4],
                ],
            );
            check.throws(() => escaped.counts(), 'closed');
            let published: number[][] | undefined;
            check.throws(
                () =>
                    runClosedWorkspace((workspace) => {
                        published = workspace.publishRows(workspace.allocate([1, 1], () => 7));
                        throw failure;
                    }),
                failure,
            );
            check.equal(published, [[7]]);
        },
    },
    {
        name: 'shape and position guards are experimental limits, including empty sections',
        run(check) {
            runClosedWorkspace((workspace) => {
                for (const shape of [[1], [-1, 2], [1.5, 2], [Infinity, 2], [0x100000000, 1], [2, Number.MAX_SAFE_INTEGER, 2]])
                    check.throws(() => workspace.allocate(shape, () => 0), shape.length === 1 ? 'at least two' : shape[0] === 0x100000000 ? 'length limits' : 'safe integer');
                const value = workspace.allocate([0, 3], () => {
                    throw new Error('Empty initializer ran.');
                });
                const region = workspace.matrix(value);
                const wideEmpty = workspace.allocate([0, Number.MAX_SAFE_INTEGER, 2], () => {
                    throw new Error('Empty initializer ran.');
                });
                check.equal(workspace.publishRows(wideEmpty), []);
                check.throws(() => workspace.get(value, 0), 'outside');
                check.throws(() => workspace.getAt(region, 0, 0), 'outside');
                const owner = workspace.allocate([2, 2], (i) => i);
                for (const index of [-1, 0.5, Number.MAX_SAFE_INTEGER]) check.throws(() => workspace.get(owner, index), index === Number.MAX_SAFE_INTEGER ? 'outside' : 'safe integer');
                check.throws(() => workspace.matrix(owner, 1), 'outside');
                check.throws(() => workspace.matrix(workspace.allocate([2, 3, 0], () => 0)), 'outside');
            });
        },
    },
    ...(['number', 'decimal'] as const).flatMap((engine): Case[] => [
        {
            name: `${engine}: heterogeneous copy delegates character, nested array and structure semantics to RuntimeValue.copy`,
            run: (check) =>
                withBackend(engine, engine === 'decimal' ? 336 : undefined, () => {
                    const source = new MultiArray(
                        [2, 2],
                        [
                            [CharString.create('original'), new Structure({ value: Complex.create('1.00000000000000000001') })],
                            [new MultiArray([1, 1], [[Complex.create(7)]]), Complex.create(3, 4)],
                        ],
                        true,
                    );
                    const expected = MultiArray.copy(source);
                    const before = RuntimeValueCodec.encode(source);
                    runClosedWorkspace((workspace) => {
                        const copied = workspace.importRows(source.dimension, presentationRows(source), { kind: 'copy-values', copy: RuntimeValue.copy });
                        const published = new MultiArray(source.dimension, undefined, true);
                        MultiArrayStorage.assignRows(published, workspace.publishRows(copied));
                        check.equal(RuntimeValueCodec.encode(published), RuntimeValueCodec.encode(expected));
                        for (let i = 0; i < 4; i++) check.same(MultiArray.linearize(published)[i] === MultiArray.linearize(source)[i], false);
                        const character = published.array[MultiArrayStorage.rowColumnIndex(published.dimension, 0, 0)];
                        const structure = published.array[MultiArrayStorage.rowColumnIndex(published.dimension, 0, 1)];
                        const nested = published.array[MultiArrayStorage.rowColumnIndex(published.dimension, 1, 0)];
                        if (!CharString.isInstanceOf(character) || !Structure.isInstanceOf(structure) || !MultiArray.isInstanceOf(nested))
                            throw new Error('Unexpected copied fixture types.');
                        character.str = 'modified';
                        structure.field.value = Complex.create(99);
                        nested.array[MultiArrayStorage.rowColumnIndex(nested.dimension, 0, 0)] = Complex.create(88);
                    });
                    check.equal(RuntimeValueCodec.encode(source), before);
                }),
        },
        {
            name: `${engine}: numeric copy, private transforms and public publication preserve source values and codec`,
            run: (check) =>
                withBackend(engine, engine === 'decimal' ? 336 : undefined, () => {
                    const source = new MultiArray([2, 3, 2], (r, c, p) => Complex.create(r + c * 10 + p * 100, -r));
                    const outer = source.array;
                    const rows = outer.slice();
                    const before = RuntimeValueCodec.encode(source);
                    const expectedCopy = MultiArray.copy(source);
                    const expected = MultiArray.rawMap(
                        MultiArray.rawMap(source, (value: ElementType) => Complex.add(value as ComplexType, Complex.one())),
                        (value: ElementType) => Complex.mul(value as ComplexType, Complex.two()),
                    );
                    const result = runClosedWorkspace((workspace) => {
                        const input = workspace.importRows(source.dimension, presentationRows(source), { kind: 'copy-values', copy: RuntimeValue.copy });
                        check.equal(
                            Array.from({ length: input.length }, (_, i) => text(workspace.get(input, i))),
                            MultiArray.linearize(expectedCopy).map(text),
                        );
                        check.same(workspace.get(input, 0) === source.array[MultiArrayStorage.rowColumnIndex(source.dimension, 0, 0)], false);
                        const first = workspace.allocate(input.dimensions, (i) => Complex.add(workspace.get(input, i) as ComplexType, Complex.one()));
                        const second = workspace.allocate(input.dimensions, (i) => Complex.mul(workspace.get(first, i), Complex.two()));
                        const result = new MultiArray(Array.from(second.dimensions));
                        MultiArrayStorage.assignRows(result, workspace.publishRows(second));
                        MultiArray.setType(result);
                        return result;
                    });
                    check.equal(RuntimeValueCodec.encode(result.value), RuntimeValueCodec.encode(expected));
                    check.equal(RuntimeValueCodec.encode(source), before);
                    check.same(source.array, outer);
                    rows.forEach((row, i) => check.same(source.array[i], row));
                    check.equal(result.counts, { rowImports: 1, importedSlots: 12, copyCalls: 12, linearAllocations: 3, rowPublications: 1, publishedSlots: 12 });
                    const descriptor = Object.getOwnPropertyDescriptor(result.value, 'array');
                    check.equal(descriptor, { value: result.value.array, writable: true, enumerable: true, configurable: true });
                    const replacement = [Complex.create(99)];
                    const dimensions = result.value.dimension;
                    result.value.array = replacement;
                    check.same(result.value.array, replacement);
                    check.same(result.value.dimension, dimensions);
                }),
        },
        {
            name: `${engine}: canonical public storage is exposed before scope, frame and parent graph publication`,
            run: (check) =>
                withBackend(engine, undefined, () => {
                    const published = runClosedWorkspace((workspace) => {
                        const value = workspace.allocate([1, 2], (i) => Complex.create(i + 1));
                        const result = new MultiArray([1, 2]);
                        MultiArrayStorage.assignRows(result, workspace.publishRows(value));
                        return result;
                    }).value;
                    const scope = Scope.create();
                    scope.defineName('A', published);
                    const frame = new CallFrame(scope, undefined, undefined, 'fixture', 1, 1, [published]);
                    const child = new MultiArray([1, 1]);
                    child.parent = published;
                    const retained = published.array;
                    retained[1] = Complex.create(88);
                    check.same(scope.resolveName('A')?.node, published);
                    check.same(frame.inputArgs[0], published);
                    check.same(child.parent, published);
                    check.same(
                        Complex.realToNumber(
                            (scope.resolveName('A')?.node as MultiArray).array[MultiArrayStorage.rowColumnIndex((scope.resolveName('A')?.node as MultiArray).dimension, 0, 1)] as ComplexType,
                        ),
                        88,
                    );
                    check.same(published.array, retained);
                }),
        },
        {
            name: `${engine}: unchanged codec round trips 2D through 7D, packed values, exact decimals and heterogeneous cells`,
            run: (check) =>
                withBackend(engine, engine === 'decimal' ? 336 : undefined, () => {
                    const numeric = shapes.map(
                        (shape) =>
                            new MultiArray(shape, (...coordinates) =>
                                Complex.create(
                                    coordinates.reduce((sum, coordinate, i) => sum + coordinate * 10 ** i, 0),
                                    -1,
                                ),
                            ),
                    );
                    numeric.push(new MultiArray([1, 4], [[Complex.create(-0), Complex.create(Infinity), Complex.create(-Infinity), Complex.create(NaN)]]));
                    numeric.push(new MultiArray([1, 2], [[Complex.create('1.00000000000000000000000000000000001', '2.00000000000000000000000000000000002'), Complex.true()]]));
                    const cells = new MultiArray(
                        [2, 2],
                        [
                            [CharString.create('text'), new Structure({ value: Complex.create('1.00000000000000000001') })],
                            [new MultiArray([1, 2], [[Complex.one(), Complex.two()]]), Complex.create(3, 4)],
                        ],
                        true,
                    );
                    const structures = new MultiArray([1, 0]);
                    structures.emptyStructureFields = ['alpha', 'beta'];
                    for (const source of [...numeric, cells, structures]) {
                        const before = RuntimeValueCodec.encode(source);
                        const result = runClosedWorkspace((workspace) => {
                            const value = workspace.importRows(source.dimension, presentationRows(source), references);
                            const output = new MultiArray(source.dimension, undefined, source.isCell);
                            MultiArrayStorage.assignRows(output, workspace.publishRows(value));
                            output.type = source.type;
                            output.emptyStructureFields = source.emptyStructureFields?.slice();
                            return output;
                        }).value;
                        const after = RuntimeValueCodec.encode(result);
                        check.equal(after, before);
                        check.equal(RuntimeValueCodec.encode(RuntimeValueCodec.decode(after)), RuntimeValueCodec.encode(RuntimeValueCodec.decode(before)));
                        check.equal(RuntimeValueCodec.encode(source), before);
                        check.same(RuntimeValueCodec.transferables(after).length, RuntimeValueCodec.transferables(before).length);
                    }
                    const exact = numeric[numeric.length - 1];
                    const encoded = RuntimeValueCodec.encode(exact);
                    if (encoded.type !== 'array') throw new Error('Expected an array payload.');
                    check.same(!!encoded.packed, engine === 'number');
                    const pages = new MultiArray(
                        [2, 3, 2],
                        [
                            [1, 3, 5],
                            [2, 4, 6],
                            [7, 9, 11],
                            [8, 10, 12],
                        ].map((row) => row.map((value) => Complex.create(value))),
                    );
                    const wire = RuntimeValueCodec.encode(pages);
                    if (wire.type !== 'array' || !wire.packed) throw new Error('Expected packed page fixture.');
                    check.equal(Array.from(wire.packed.real), [1, 3, 5, 2, 4, 6, 7, 9, 11, 8, 10, 12]);
                }),
        },
    ]),
];

export async function runWorkspaceCase(item: Case): Promise<number> {
    const checks = new Checks();
    await item.run(checks);
    return checks.count;
}

export async function validateWorkspace(): Promise<{ cases: number; checks: number; names: string[] }> {
    let checks = 0;
    for (const item of workspaceCases) checks += await runWorkspaceCase(item);
    return { cases: workspaceCases.length, checks, names: workspaceCases.map((item) => item.name) };
}
