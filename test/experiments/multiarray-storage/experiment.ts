import { presentationRows } from '../../helpers/ArrayStorage';
import { CharString } from '../../../src/CharString';
import { Complex, type ComplexType } from '../../../src/Complex';
import { MultiArray, type ElementType } from '../../../src/MultiArray';
import { RuntimeValue } from '../../../src/RuntimeValue';
import { RuntimeValueCodec } from '../../../src/RuntimeValueCodec';
import { Structure } from '../../../src/Structure';
import { summarize } from '../../../script/benchmark/statistics.mjs';
import {
    cloneReferences,
    containerArrays,
    create,
    exportRows,
    foldAxis,
    gemm,
    get,
    growRows,
    importRows,
    kinds,
    legacyPipeline,
    linearValues,
    mapLegacyOrder,
    permute,
    renderRows,
    reshapeReferences,
    scanDirect,
    set,
    sortFirstAxis,
    window,
    type Kind,
    type Layout,
} from './layouts';

export const shapes = [
    [0, 0],
    [0, 3],
    [3, 0],
    [0, 3, 2],
    [2, 0, 2],
    [2, 3, 0],
    [1, 1],
    [1, 7],
    [7, 1],
    [2, 3],
    [2, 3, 2],
    [2, 3, 2, 2],
    [2, 3, 2, 1, 2],
    [2, 1, 2, 1, 2, 2],
    [1, 2, 1, 2, 1, 2, 2],
];

function signature(value: unknown): string {
    return JSON.stringify(value, (_key, item) => (ArrayBuffer.isView(item) ? Array.from(item as unknown as ArrayLike<number>) : item));
}
function scalarText(value: ComplexType): string {
    return `${value.re.toString()},${value.im.toString()},${value.type}`;
}
function numeric(value: ElementType): ComplexType {
    if (!Complex.isInstanceOf(value)) throw new TypeError('Expected a numeric fixture.');
    return value;
}

export async function withBackend<T>(engine: 'number' | 'decimal', precision: number | undefined, action: () => T | Promise<T>): Promise<T> {
    const previous = Complex.engine;
    Complex.engine = engine;
    const settings = { ...Complex.settings };
    try {
        if (precision !== undefined) Complex.set({ precision, precisionCompare: 7 });
        return await action();
    } finally {
        Complex.set(settings);
        Complex.engine = previous;
    }
}

// Independent literal checks plus the unchanged engine as a read-only oracle.
// Does not claim malformed-storage, callback live-row, COW or native ABI compatibility.
export async function validate(): Promise<{ checks: number; oracleFixtures: number }> {
    let checks = 0;
    let oracleFixtures = 0;
    const equal = (actual: unknown, expected: unknown, label: string) => {
        checks++;
        if (signature(actual) !== signature(expected)) throw new Error(`Validation failed: ${label}`);
    };
    const same = (actual: unknown, expected: unknown, label: string) => {
        checks++;
        if (actual !== expected) throw new Error(`Identity validation failed: ${label}`);
    };
    for (const shape of shapes) {
        const count = shape.reduce((a, b) => a * b, 1);
        const payload = Array.from({ length: count }, (_, i) => ({ id: i + 1 }));
        for (const kind of kinds) {
            const model = create(kind, shape, (i) => payload[i]);
            equal(model.dimensions, shape, `${kind} shape ${shape}`);
            equal(
                linearValues(model).map((v) => v.id),
                payload.map((v) => v.id),
                `${kind} sequence ${shape}`,
            );
            const copied = importRows(kind, shape, exportRows(model));
            equal(
                linearValues(copied).map((v) => v.id),
                payload.map((v) => v.id),
                `${kind} round trip ${shape}`,
            );
            for (let i = 0; i < count; i++) same(get(copied, i), payload[i], `${kind} reference ${shape}/${i}`);
        }
    }
    for (const engine of ['number', 'decimal'] as const) {
        await withBackend(engine, engine === 'decimal' ? 336 : undefined, () => {
            for (const inputShape of shapes) {
                const source = new MultiArray(inputShape, (...coordinates) =>
                    Complex.create(
                        coordinates.reduce((a, v, i) => a + v * 10 ** i, 0),
                        -1,
                    ),
                );
                const rows = source.array;
                const originalRows = rows.slice();
                const expected = MultiArray.linearize(source).map(numeric);
                const wireBefore = signature(RuntimeValueCodec.encode(source));
                for (const kind of kinds) {
                    const model = importRows(kind, source.dimension, presentationRows(source));
                    equal(
                        linearValues(model).map((v) => scalarText(numeric(v))),
                        expected.map(scalarText),
                        `${engine}/${kind} engine order ${inputShape}`,
                    );
                    for (let i = 0; i < expected.length; i++) same(get(model, i), expected[i], `${engine}/${kind} imported reference`);
                    const bridge = new MultiArray(source.dimension, exportRows(model));
                    equal(signature(RuntimeValueCodec.encode(bridge)), wireBefore, `${engine}/${kind} unchanged wire ${inputShape}`);
                    const owned = mapLegacyOrder(model, (value) => RuntimeValue.copy(value));
                    equal(
                        linearValues(owned).map((v) => scalarText(numeric(v))),
                        expected.map(scalarText),
                        `${engine}/${kind} value copy`,
                    );
                    if (expected.length > 0) {
                        same(get(owned, 0) === expected[0], false, `${engine}/${kind} copied numeric object`);
                        set(model, 0, Complex.create(999));
                    }
                    same(source.array, rows, `${engine}/${kind} engine outer identity`);
                    originalRows.forEach((row, i) => same(source.array[i], row, `${engine}/${kind} engine row identity`));
                    equal(signature(RuntimeValueCodec.encode(source)), wireBefore, `${engine}/${kind} engine remains unchanged`);
                    oracleFixtures++;
                }
            }
            const cells = new MultiArray(
                [2, 2],
                [
                    [CharString.create('text'), new Structure({ value: Complex.create('1.00000000000000000001') })],
                    [new MultiArray([1, 2], [[Complex.one(), Complex.two()]]), Complex.create('1.00000000000000000001', '2.00000000000000000002')],
                ],
                true,
            );
            for (const kind of kinds) {
                const model = importRows(kind, cells.dimension, presentationRows(cells));
                const bridge = new MultiArray(cells.dimension, exportRows(model), true);
                equal(signature(RuntimeValueCodec.encode(bridge)), signature(RuntimeValueCodec.encode(cells)), `${engine}/${kind} generic cells and exact decimals`);
                oracleFixtures++;
            }
            for (const kind of kinds) {
                const a = importRows(
                    kind,
                    [2, 3],
                    [
                        [1, 2, 3],
                        [4, 5, 6],
                    ].map((r) => r.map((n) => Complex.create(n))),
                );
                const b = importRows(
                    kind,
                    [3, 2],
                    [
                        [7, 8],
                        [9, 10],
                        [11, 12],
                    ].map((r) => r.map((n) => Complex.create(n))),
                );
                const product = gemm(
                    kind,
                    window(a, 0, 0, 2, 3),
                    window(b, 0, 0, 3, 2),
                    () => Complex.zero(),
                    (sum, x, y) => Complex.mulAndSumTo(sum, x, y),
                );
                equal(linearValues(product).map(Complex.realToNumber), [58, 139, 64, 154], `${engine}/${kind} literal GEMM`);
                const parentA = create(kind, [5, 6, 2], (i) => Complex.create(100 * Math.floor(i / 30) + 10 * (Math.floor(i / 5) % 6) + (i % 5)));
                const parentB = create(kind, [7, 5], (i) => Complex.create((i % 7) + 1 + 2 * Math.floor(i / 7)));
                const subProduct = gemm(
                    kind,
                    window(parentA, 1, 2, 2, 3, 1),
                    window(parentB, 2, 1, 3, 2),
                    () => Complex.zero(),
                    (sum, x, y) => Complex.mulAndSumTo(sum, x, y),
                );
                equal(linearValues(subProduct).map(Complex.realToNumber), [2378, 2396, 3164, 3188], `${engine}/${kind} offset and parent leading dimension`);
            }
        });
    }
    for (const kind of kinds) {
        const source = create(kind, [2, 3, 2], (i) => i + 1);
        equal(
            exportRows(source),
            [
                [1, 3, 5],
                [2, 4, 6],
                [7, 9, 11],
                [8, 10, 12],
            ],
            `${kind} literal rows`,
        );
        equal(linearValues(permute(source, [2, 0, 1])), [1, 7, 2, 8, 3, 9, 4, 10, 5, 11, 6, 12], `${kind} literal permutation`);
        equal(linearValues(reshapeReferences(source, [3, 2, 2])), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], `${kind} reshape`);
        equal(linearValues(growRows(source, 1, () => 0)), [1, 2, 0, 3, 4, 0, 5, 6, 0, 7, 8, 0, 9, 10, 0, 11, 12, 0], `${kind} grow first axis`);
        const expectedReductions = [
            [3, 7, 11, 15, 19, 23],
            [9, 12, 27, 30],
            [8, 10, 12, 14, 16, 18],
        ];
        expectedReductions.forEach((expected, axis) =>
            equal(
                linearValues(
                    foldAxis(
                        source,
                        axis,
                        () => 0,
                        (a, b) => a + b,
                    ),
                ),
                expected,
                `${kind} fold ${axis}`,
            ),
        );
        const trace: number[][] = [];
        mapLegacyOrder(source, (value, linear, row, column) => {
            trace.push([value, linear, row, column]);
            return value;
        });
        equal(
            trace,
            [
                [1, 0, 0, 0],
                [3, 2, 0, 1],
                [5, 4, 0, 2],
                [2, 1, 1, 0],
                [4, 3, 1, 1],
                [6, 5, 1, 2],
                [7, 6, 2, 0],
                [9, 8, 2, 1],
                [11, 10, 2, 2],
                [8, 7, 3, 0],
                [10, 9, 3, 1],
                [12, 11, 3, 2],
            ],
            `${kind} preserved traversal order`,
        );
        equal(linearValues(source), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], `${kind} inputs unmodified`);
        equal(renderRows(source, String), '1,3,5;2,4,6;7,9,11;8,10,12', `${kind} row rendering`);
    }
    return { checks, oracleFixtures };
}

type Token = { value: number };
type Job = { run: () => unknown; fingerprint: (_result: unknown) => string };
type Case = { id: string; backend: 'references' | 'number' | 'decimal'; precision?: number; prepare: (_kind: Kind) => Job };
const token = (i: number): Token => ({ value: ((i * 17 + 11) % 257) - 128 });
const tokenNumber = (v: Token) => v.value;
const layoutFingerprint =
    <T>(text: (_v: T) => string) =>
    (result: unknown) =>
        linearValues(result as Layout<T>)
            .map(text)
            .join('|');
const rowsFingerprint =
    <T>(text: (_v: T) => string) =>
    (result: unknown) =>
        (result as T[][]).map((row) => row.map(text).join('|')).join(';');
const basicFingerprint = (result: unknown) => String(result);

function referenceCases(): Case[] {
    const shape = [128, 512];
    const cases: Case[] = [];
    for (const [label, dimensions] of [
        ['square', [256, 256]],
        ['row-vector', [1, 65536]],
        ['column-vector', [65536, 1]],
        ['nd', [16, 32, 8, 16]],
    ] as const) {
        cases.push({
            id: `refs.construct.${label}`,
            backend: 'references',
            prepare: (kind) => ({ run: () => create(kind, dimensions, token), fingerprint: layoutFingerprint((v: Token) => String(v.value)) }),
        });
        cases.push({
            id: `refs.copy.${label}`,
            backend: 'references',
            prepare: (kind) => {
                const source = create(kind, dimensions, token);
                return { run: () => cloneReferences(source), fingerprint: layoutFingerprint((v: Token) => String(v.value)) };
            },
        });
    }
    for (const traversal of ['direct', 'linear', 'random', 'row', 'column'] as const) {
        cases.push({
            id: `refs.scan.${traversal}`,
            backend: 'references',
            prepare: (kind) => {
                const source = create(kind, shape, token);
                const random = Array.from({ length: source.length }, (_, i) => (Math.imul(i + 1, 2654435761) >>> 0) % source.length);
                return {
                    fingerprint: basicFingerprint,
                    run: () => {
                        if (traversal === 'direct') return scanDirect(source, tokenNumber);
                        let checksum = 0;
                        if (traversal === 'linear' || traversal === 'random') {
                            for (let i = 0; i < source.length; i++) checksum += get(source, traversal === 'linear' ? i : random[i]).value;
                        } else if (traversal === 'row') {
                            for (let r = 0; r < source.height; r++) for (let c = 0; c < source.width; c++) checksum += get(source, c * source.height + r).value;
                        } else {
                            for (let c = 0; c < source.width; c++) for (let r = 0; r < source.height; r++) checksum += get(source, c * source.height + r).value;
                        }
                        return checksum;
                    },
                };
            },
        });
    }
    const referenceJob = (id: string, dimensions: number[], operation: (_source: Layout<Token>) => Layout<Token> | Layout<number>): Case => ({
        id,
        backend: 'references',
        prepare: (kind) => {
            const source = create(kind, dimensions, token);
            return {
                run: () => operation(source),
                fingerprint: (result) =>
                    linearValues(result as Layout<Token | number>)
                        .map((v) => (typeof v === 'number' ? v : v.value))
                        .join('|'),
            };
        },
    });
    cases.push(referenceJob('refs.grow.rows', shape, (source) => growRows(source, 1, () => ({ value: 0 }))));
    cases.push(referenceJob('refs.reshape.regroup', shape, (source) => reshapeReferences(source, [256, 256])));
    cases.push(referenceJob('refs.permute.4d', [16, 32, 8, 16], (source) => permute(source, [2, 0, 3, 1])));
    cases.push(
        referenceJob('refs.fold.axis0', shape, (source) =>
            foldAxis(
                source,
                0,
                () => 0,
                (a, b) => a + b.value,
            ),
        ),
    );
    cases.push(
        referenceJob('refs.fold.axis2', [16, 32, 8, 16], (source) =>
            foldAxis(
                source,
                2,
                () => 0,
                (a, b) => a + b.value,
            ),
        ),
    );
    cases.push(referenceJob('refs.sort.columns', shape, (source) => sortFirstAxis(source, (a, b) => a.value - b.value)));
    cases.push({
        id: 'refs.render.rows',
        backend: 'references',
        prepare: (kind) => {
            const source = create(kind, [64, 128, 2], token);
            return { run: () => renderRows(source, (v) => String(v.value)), fingerprint: basicFingerprint };
        },
    });
    for (const direction of ['import', 'export', 'pipeline'] as const) {
        cases.push({
            id: `refs.bridge.${direction}`,
            backend: 'references',
            prepare: (kind) => {
                const rows = exportRows(create('rows', shape, token));
                const source = importRows(kind, shape, rows);
                if (direction === 'import') return { run: () => importRows(kind, shape, rows), fingerprint: layoutFingerprint((v: Token) => String(v.value)) };
                if (direction === 'export') return { run: () => exportRows(source), fingerprint: rowsFingerprint((v: Token) => String(v.value)) };
                return { run: () => legacyPipeline(kind, shape, rows, (v) => ({ value: v.value + 1 })), fingerprint: rowsFingerprint((v: Token) => String(v.value)) };
            },
        });
    }
    return cases;
}

function numericAt(i: number): ComplexType {
    // Repeating decimal components exercise the configured precision; fixture setup is not timed.
    return Complex.rdiv(Complex.create((i % 17) + 1, (i % 5) - 2), Complex.create(7, 3));
}
function numericCases(): Case[] {
    const cases: Case[] = [];
    for (const [backend, precision] of [
        ['number', undefined],
        ['decimal', 34],
        ['decimal', 336],
    ] as const) {
        const label = backend === 'number' ? 'number' : `decimal${precision}`;
        const shape = backend === 'number' ? [64, 128] : [32, 32];
        for (const operation of ['copy', 'map', 'fold', 'pipeline'] as const) {
            cases.push({
                id: `${label}.${operation}`,
                backend,
                precision,
                prepare: (kind) => {
                    const source = create(kind, shape, numericAt);
                    const rows = exportRows(source);
                    const increment = Complex.create('0.125', '0.0625');
                    const text = (v: ComplexType) => scalarText(v);
                    if (operation === 'copy') return { run: () => mapLegacyOrder(source, (v) => v.copy()), fingerprint: layoutFingerprint(text) };
                    if (operation === 'map') return { run: () => mapLegacyOrder(source, (v) => Complex.add(v, increment)), fingerprint: layoutFingerprint(text) };
                    if (operation === 'fold')
                        return {
                            run: () =>
                                foldAxis(
                                    source,
                                    0,
                                    () => Complex.zero(),
                                    (a, b) => Complex.add(a, b),
                                ),
                            fingerprint: layoutFingerprint(text),
                        };
                    return { run: () => legacyPipeline(kind, shape, rows, (v) => Complex.add(v, increment)), fingerprint: rowsFingerprint(text) };
                },
            });
        }
        for (const submatrix of [false, true]) {
            cases.push({
                id: `${label}.gemm.${submatrix ? 'offset' : 'whole'}`,
                backend,
                precision,
                prepare: (kind) => {
                    const n = backend === 'number' ? 32 : precision === 34 ? 16 : 12;
                    const parent = submatrix ? n + 7 : n;
                    const left = create(kind, [parent, parent, 2], numericAt);
                    const right = create(kind, [parent + 2, parent], (i) => numericAt(i + 3));
                    const a = window(left, submatrix ? 2 : 0, submatrix ? 3 : 0, n, n, submatrix ? 1 : 0);
                    const b = window(right, submatrix ? 3 : 0, submatrix ? 1 : 0, n, n);
                    return {
                        run: () =>
                            gemm(
                                kind,
                                a,
                                b,
                                () => Complex.zero(),
                                (sum, x, y) => Complex.mulAndSumTo(sum, x, y),
                            ),
                        fingerprint: layoutFingerprint(scalarText),
                    };
                },
            });
        }
    }
    return cases;
}

export type TimingOptions = { samples: number; warmups: number; targetMs: number; round: number; filter?: string };
let sink: unknown;
export async function timings(options: TimingOptions, progress: (_id: string) => void = () => undefined) {
    const results: Array<{ id: string; backend: string; precision?: number; kind: Kind; iterations: number; samplesMs: number[]; timingMs: ReturnType<typeof summarize> }> = [];
    const cases = [...referenceCases(), ...numericCases()].filter((item) => !options.filter || item.id.includes(options.filter));
    if (cases.length === 0) throw new Error('No matching experiment cases.');
    const ordered = [...cases.slice(options.round % cases.length), ...cases.slice(0, options.round % cases.length)];
    for (const item of ordered) {
        const action = async () => {
            const jobs = kinds.map((kind) => ({ kind, ...item.prepare(kind), expected: '', lastResult: undefined as unknown }));
            for (const job of jobs) job.expected = job.fingerprint(job.run());
            if (jobs.some((job) => job.expected !== jobs[0].expected)) throw new Error(`Full dataset mismatch: ${item.id}`);
            const batch = (job: (typeof jobs)[number], count: number): number => {
                const start = performance.now();
                for (let i = 0; i < count; i++) sink = job.run();
                const elapsed = performance.now() - start;
                job.lastResult = sink;
                return elapsed;
            };
            let iterations = 1;
            while (Math.min(...jobs.map((job) => batch(job, iterations))) < options.targetMs && iterations < 1024) iterations *= 2;
            for (let warmup = 0; warmup < options.warmups; warmup++) for (const job of jobs) batch(job, iterations);
            const samples = jobs.map(() => [] as number[]);
            for (let sample = 0; sample < options.samples; sample++) {
                for (let index = 0; index < jobs.length; index++) {
                    const which = (index + sample + options.round) % jobs.length;
                    samples[which].push(batch(jobs[which], iterations) / iterations);
                }
            }
            jobs.forEach((job, index) => {
                if (job.fingerprint(job.lastResult) !== job.expected) throw new Error(`Unstable dataset: ${item.id}/${job.kind}`);
                results.push({ id: item.id, backend: item.backend, precision: item.precision, kind: job.kind, iterations, samplesMs: samples[index], timingMs: summarize(samples[index]) });
            });
            sink = undefined;
        };
        if (item.backend === 'references') await action();
        else await withBackend(item.backend, item.precision, action);
        progress(item.id);
        await new Promise((resolve) => setTimeout(resolve, 0));
    }
    return results;
}

let memoryFixture: Layout<unknown> | undefined;
export async function retainMemoryFixture(kind: Kind, dimensions: number[], payload: 'shared' | 'number' | 'decimal') {
    const build = () => {
        const shared = Object.freeze({ value: 1 });
        memoryFixture = create(kind, dimensions, (i) => (payload === 'shared' ? shared : Complex.create((i % 17) + 1, (i % 5) - 2)));
        return { length: memoryFixture.length, containerArrays: containerArrays(memoryFixture), firstPresent: memoryFixture.length > 0 && get(memoryFixture, 0) !== undefined };
    };
    return payload === 'shared' ? build() : withBackend(payload, payload === 'decimal' ? 336 : undefined, build);
}
export function releaseMemoryFixture(): void {
    memoryFixture = undefined;
    sink = undefined;
}
