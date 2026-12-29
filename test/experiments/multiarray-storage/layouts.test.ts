import { presentationRows } from '../../helpers/ArrayStorage';
import assert from 'node:assert/strict';
import test from 'node:test';
import { Complex } from '../../../src/Complex';
import { MultiArray } from '../../../src/MultiArray';
import { validate, withBackend } from './experiment';
import {
    cloneReferences,
    containerArrays,
    create,
    exportRows,
    get,
    growRows,
    importRows,
    kinds,
    legacyPipeline,
    linearValues,
    mapLegacyOrder,
    permute,
    reshapeReferences,
    set,
    sortFirstAxis,
    window,
} from './layouts';

test('all models pass literal and unchanged-engine oracles through seven dimensions and both numeric backends', async () => {
    const report = await validate();
    assert.equal(report.oracleFixtures, 96);
    assert.ok(report.checks > 1000);
    console.log(`Isolated validation: ${report.checks} checks, ${report.oracleFixtures} engine/codec fixtures.`);
});

for (const kind of kinds) {
    test(`${kind}: owns shape and container positions while retaining generic payload references`, () => {
        const shape = [2, 3, 2];
        const payload = Array.from({ length: 12 }, (_, i) => ({ value: i + 1 }));
        const model = create(kind, shape, (i) => payload[i]);
        shape[0] = 99;
        assert.deepEqual(model.dimensions, [2, 3, 2]);
        assert.equal('array' in model, false);
        assert.equal(model instanceof MultiArray, false);
        const copy = cloneReferences(model);
        const replacement = { value: 100 };
        set(copy, 0, replacement);
        assert.equal(get(model, 0), payload[0]);
        payload[1].value = 20;
        assert.equal(get(copy, 1).value, 20);
        assert.equal(get(model, 1), get(copy, 1));
    });

    test(`${kind}: explicit row conversion has detached positions and shared elements`, () => {
        const rows = [
            [{ value: 1 }, { value: 3 }],
            [{ value: 2 }, { value: 4 }],
        ];
        const model = importRows(kind, [2, 2], rows);
        const exported = exportRows(model);
        assert.notEqual(exported, rows);
        assert.notEqual(exported[0], rows[0]);
        assert.equal(exported[0][0], rows[0][0]);
        rows[0][0] = { value: 99 };
        exported[0][1] = { value: 88 };
        assert.deepEqual(
            linearValues(model).map((v) => v.value),
            [1, 2, 3, 4],
        );
    });

    test(`${kind}: shape regrouping copies positions and preserves object identity`, () => {
        const model = create(kind, [2, 3, 2], (i) => ({ value: i + 1 }));
        const reshaped = reshapeReferences(model, [3, 2, 2]);
        assert.deepEqual(reshaped.dimensions, [3, 2, 2]);
        assert.equal(get(reshaped, 9), get(model, 9));
        set(reshaped, 0, { value: 99 });
        assert.equal(get(model, 0).value, 1);
        assert.throws(() => reshapeReferences(model, [2, 2]), RangeError);
    });

    test(`${kind}: inverse permutation restores a non-square five-dimensional fixture`, () => {
        const model = create(kind, [2, 3, 2, 1, 2], (i) => ({ value: i + 1 }));
        const axes = [4, 2, 0, 3, 1];
        const inverse = [2, 4, 1, 3, 0];
        const restored = permute(permute(model, axes), inverse);
        assert.deepEqual(restored.dimensions, model.dimensions);
        linearValues(restored).forEach((value, i) => assert.equal(value, get(model, i)));
    });

    test(`${kind}: stable column sorting does not modify source containers`, () => {
        const payload = [
            { key: 3, tag: 'a' },
            { key: 1, tag: 'b' },
            { key: 1, tag: 'c' },
            { key: 2, tag: 'd' },
        ];
        const source = create(kind, [4, 1], (i) => payload[i]);
        const sorted = sortFirstAxis(source, (a, b) => a.key - b.key);
        assert.deepEqual(
            linearValues(sorted).map((v) => v.tag),
            ['b', 'c', 'd', 'a'],
        );
        assert.deepEqual(
            linearValues(source).map((v) => v.tag),
            ['a', 'b', 'c', 'd'],
        );
        assert.equal(get(sorted, 0), payload[1]);
    });

    test(`${kind}: first-axis growth works for zero-height arrays and invokes fill once per new position`, () => {
        let calls = 0;
        const empty = create<number>(kind, [0, 3, 2], () => {
            throw Error('Empty input must not be read.');
        });
        const grown = growRows(empty, 2, () => ++calls);
        assert.deepEqual(grown.dimensions, [2, 3, 2]);
        assert.equal(calls, 12);
        assert.equal(grown.length, 12);
        assert.equal(empty.length, 0);
        assert.deepEqual(
            linearValues(grown)
                .slice()
                .sort((a, b) => a - b),
            [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
        );
    });

    test(`${kind}: row-oriented callbacks retain order and original thrown identity without a live-row facade`, () => {
        const source = create(kind, [2, 3, 2], (i) => i + 1);
        const failure = new Error('stop');
        const seen: number[] = [];
        assert.throws(
            () =>
                mapLegacyOrder(source, (value) => {
                    seen.push(value);
                    if (seen.length === 4) throw failure;
                    return value;
                }),
            (error) => error === failure,
        );
        assert.deepEqual(seen, [1, 3, 5, 2]);
        assert.deepEqual(linearValues(source), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    });

    test(`${kind}: complete legacy pipeline preserves row callback order and original input`, () => {
        const rows = [
            [1, 3, 5],
            [2, 4, 6],
            [7, 9, 11],
            [8, 10, 12],
        ];
        const seen: number[] = [];
        const result = legacyPipeline(kind, [2, 3, 2], rows, (value) => {
            seen.push(value);
            return value * 10;
        });
        assert.deepEqual(seen, [1, 3, 5, 2, 4, 6, 7, 9, 11, 8, 10, 12]);
        assert.deepEqual(result, [
            [10, 30, 50],
            [20, 40, 60],
            [70, 90, 110],
            [80, 100, 120],
        ]);
        assert.deepEqual(rows, [
            [1, 3, 5],
            [2, 4, 6],
            [7, 9, 11],
            [8, 10, 12],
        ]);
    });

    test(`${kind}: a matrix window borrows parent storage and retains parent leading dimension`, () => {
        const source = create(kind, [5, 6, 2], (i) => i + 1);
        const view = window(source, 1, 2, 2, 3, 1);
        assert.equal(view.storage, source);
        assert.equal(view.offset, 41);
        assert.equal(view.columnStride, 5);
        assert.deepEqual([view.rows, view.columns], [2, 3]);
        assert.equal(get(view.storage, view.offset + view.columnStride + 1), 48);
        assert.throws(() => window(source, 4, 0, 2, 1), RangeError);
    });
}

test('container counts expose aspect-ratio costs independently of JS engine allocation choices', () => {
    assert.deepEqual(
        kinds.map((kind) => containerArrays(create(kind, [1, 100], () => null))),
        [2, 101, 1],
    );
    assert.deepEqual(
        kinds.map((kind) => containerArrays(create(kind, [100, 1], () => null))),
        [101, 2, 1],
    );
    const model = create('columns', [2, 3, 2], (i) => i + 1);
    assert.equal(model.kind, 'columns');
    if (model.kind !== 'columns') throw Error('Expected columns.');
    assert.deepEqual(model.columns, [
        [1, 2],
        [3, 4],
        [5, 6],
        [7, 8],
        [9, 10],
        [11, 12],
    ]);
});

test('backend and decimal settings are restored even when an experiment fails', async () => {
    const previousEngine = Complex.engine;
    Complex.engine = 'decimal';
    const previousSettings = { ...Complex.settings };
    Complex.engine = previousEngine;
    const failure = new Error('stop');
    await assert.rejects(
        withBackend('decimal', 34, () => {
            throw failure;
        }),
        (error) => error === failure,
    );
    assert.equal(Complex.engine, previousEngine);
    Complex.engine = 'decimal';
    assert.deepEqual(Complex.settings, previousSettings);
    Complex.engine = previousEngine;
});

test('prototype guards do not normalize or change the legacy engine empty-storage divergence', () => {
    const engine = new MultiArray([2, 3, 0]);
    MultiArray.fromFlatArray(engine, []);
    assert.equal(MultiArray.linearLength(engine), 6);
    for (const kind of kinds) assert.throws(() => importRows(kind, engine.dimension, presentationRows(engine)), RangeError);
    assert.equal(MultiArray.linearLength(engine), 6);
});
