import { MultiArrayStorage } from './MultiArrayStorage';
import type { VectorRef } from './ArrayReference';
/// <reference types="jest" />
import { CharString } from './CharString';
import { Complex, type ComplexType } from './Complex';
import { MultiArray, type ElementType } from './MultiArray';

const numeric = (value: ElementType): ComplexType => {
    if (!Complex.isInstanceOf(value)) throw new TypeError('Expected a complex scalar in a contract fixture.');
    return value;
};
const real = (value: ElementType): number => Complex.realToNumber(numeric(value));
const values = (array: MultiArray): number[] => MultiArray.linearize(array).map(real);
const matrix = (rows: number[][]): MultiArray =>
    new MultiArray(
        [rows.length, rows[0].length],
        rows.map((row) => row.map((value) => Complex.create(value))),
    );
const pages = (): MultiArray =>
    new MultiArray(
        [2, 3, 2],
        [
            [1, 3, 5],
            [2, 4, 6],
            [7, 9, 11],
            [8, 10, 12],
        ].map((row) => row.map((value) => Complex.create(value))),
    );
const thrownBy = (action: () => unknown): unknown => {
    try {
        action();
    } catch (error) {
        return error;
    }
    throw new Error('Expected the contract fixture to throw.');
};

// These characterize the current host API, including exposed storage and callback effects.
// They do not define new storage invariants or corrected MATLAB/Octave language semantics.
describe.each(['number', 'decimal'] as const)('MultiArray public contracts (%s backend)', (engine) => {
    let previousEngine: typeof Complex.engine;
    beforeEach(() => {
        previousEngine = Complex.engine;
        Complex.engine = engine;
    });
    afterEach(() => {
        Complex.engine = previousEngine;
    });

    describe('Exposed canonical storage', () => {
        it('exposes one real linear Array through an own writable enumerable configurable property', () => {
            const array = pages(),
                storage = array.array;
            expect(Array.isArray(storage)).toBe(true);
            expect(storage.every(Complex.isInstanceOf)).toBe(true);
            expect(storage.map(real)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
            expect(Object.getOwnPropertyDescriptor(array, 'array')).toEqual({ value: storage, writable: true, enumerable: true, configurable: true });
        });
        it('reflects retained-storage slot replacement and mutable payloads in language selection', () => {
            const array = pages(),
                storage = array.array,
                replacement = Complex.create(90);
            storage[8] = replacement;
            expect(MultiArray.firstElement(MultiArray.getElements(array, 'A', [], [Complex.create(9)]))).toBe(replacement);
            Complex.realSet(replacement, 91);
            expect(values(array)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 91, 10, 11, 12]);
        });
        it('replaces a slot without adopting a separate row container', () => {
            const array = matrix([
                    [1, 3],
                    [2, 4],
                ]),
                storage = array.array,
                displaced = storage[0];
            const replacement = Complex.create(10);
            storage[0] = replacement;
            Complex.realSet(numeric(displaced), 99);
            expect(array.array).toBe(storage);
            expect(array.array[0]).toBe(replacement);
            expect(values(array)).toEqual([10, 2, 3, 4]);
        });
        it('adopts replacement linear storage without normalizing metadata', () => {
            const array = matrix([[1, 2]]);
            MultiArray.setType(array);
            const dimensions = array.dimension,
                type = array.type,
                old = array.array;
            const replacement = [Complex.create(10), Complex.create(20)];
            array.array = replacement;
            old[0] = Complex.create(99);
            replacement[1] = Complex.create(21);
            expect(array.array).toBe(replacement);
            expect(array.dimension).toBe(dimensions);
            expect(array.type).toBe(type);
            expect(values(array)).toEqual([10, 21]);
        });
        it('applies native reverse and splice to the canonical linear sequence', () => {
            const array = matrix([
                    [1, 3],
                    [2, 4],
                ]),
                storage = array.array,
                last = storage[3];
            expect(storage.reverse()).toBe(storage);
            expect(storage[0]).toBe(last);
            const replacement = Complex.create(10);
            storage.splice(1, 1, replacement);
            expect(values(array)).toEqual([4, 10, 2, 1]);
            expect(array.dimension).toEqual([2, 2]);
        });
        it('allows sparse slots and raw lengths without synchronizing dimensions or type', () => {
            const array = matrix([[1, 2]]);
            MultiArray.setType(array);
            const type = array.type,
                data = array.array;
            data.push(CharString.create('x'));
            delete data[1];
            data.push(Complex.create(3));
            expect(data.length).toBe(4);
            expect(1 in data).toBe(false);
            expect(MultiArray.linearLength(array)).toBe(4);
            expect(array.dimension).toEqual([1, 2]);
            expect(array.type).toBe(type);
            data.length = 1;
            expect(array.array).toBe(data);
            expect(array.dimension).toEqual([1, 2]);
        });
        it('shares heterogeneous values inserted through public slots', () => {
            const array = new MultiArray([1, 2], undefined, true),
                text = CharString.create('x'),
                nested = matrix([[7]]);
            array.array[0] = text;
            array.array[1] = nested;
            text.str = 'changed';
            nested.array[0] = Complex.create(8);
            expect(MultiArray.linearize(array)).toEqual([text, nested]);
            expect(array.array[0]).toBe(text);
            expect(values(nested)).toEqual([8]);
        });
        it('copies row-oriented constructor input through the payload copy protocol', () => {
            const shape = [1, 2],
                element = Complex.one(),
                row = [element, Complex.two()],
                storage = [row];
            const array = new MultiArray(shape, storage);
            expect(array.dimension).not.toBe(shape);
            expect(array.array).not.toBe(row);
            expect(array.array[0]).not.toBe(element);
            shape[1] = 99;
            row[1] = Complex.create(20);
            Complex.realSet(element, 10);
            expect(array.dimension).toEqual([1, 2]);
            expect(values(array)).toEqual([1, 2]);
        });
        it('adopts firstRow storage and repacks appendRow while sharing and linking payloads', () => {
            const first = [Complex.one(), Complex.create(3)],
                second = [Complex.two(), Complex.create(4)];
            const array = MultiArray.firstRow(first, true);
            expect(array.array).toBe(first);
            expect(MultiArray.appendRow(array, second)).toBe(array);
            expect(array.array).not.toBe(first);
            for (const element of [...first, ...second]) expect(element.parent).toBe(array);
            expect(array.array[3]).toBe(second[1]);
            second[1] = Complex.create(40);
            expect(values(array)).toEqual([1, 2, 3, 4]);
            expect(array.isCell).toBe(true);
        });
        it('copies column-vector positions while sharing stored payloads', () => {
            const array = MultiArray.toColumnVector([Complex.one(), Complex.two()]),
                column = MultiArray.fromColumnVector(array);
            expect(column).not.toBe(array.array);
            expect(column[0]).toBe(array.array[0]);
            Complex.realSet(numeric(column[0]), 10);
            column[1] = Complex.create(20);
            expect(values(array)).toEqual([10, 2]);
        });
        it('preserves identity on no-op growth and shares old payloads after real growth', () => {
            const array = matrix([
                    [1, 3],
                    [2, 4],
                ]),
                storage = array.array,
                element = storage[0],
                dimensions = array.dimension;
            MultiArray.expand(array, [2, 2]);
            expect(array.array).toBe(storage);
            expect(array.dimension).toBe(dimensions);
            MultiArray.expand(array, [3, 2]);
            expect(array.array).not.toBe(storage);
            expect(array.array[0]).toBe(element);
            storage[0] = Complex.create(99);
            Complex.realSet(numeric(element), 10);
            expect(values(array)).toEqual([10, 2, 0, 3, 4, 0]);
        });
        it('writes a page into retained canonical storage and shares replacement payloads', () => {
            const array = pages(),
                storage = array.array;
            const replacement = [
                [13, 15, 17],
                [14, 16, 18],
            ].map((row) => row.map((value) => Complex.create(value)));
            MultiArray.setPage(array, 1, replacement);
            expect(array.array).toBe(storage);
            expect(array.array[6]).toBe(replacement[0][0]);
            replacement[0][1] = Complex.create(99);
            Complex.realSet(replacement[0][0], 130);
            expect(values(array)).toEqual([1, 2, 3, 4, 5, 6, 130, 14, 15, 16, 17, 18]);
        });
        it('retains allocated storage when fromFlatArray replaces its slots', () => {
            const array = matrix([
                    [0, 0],
                    [0, 0],
                ]),
                storage = array.array,
                flat = [1, 2, 3, 4].map((value) => Complex.create(value)),
                first = flat[0];
            MultiArray.fromFlatArray(array, flat);
            expect(array.array).toBe(storage);
            expect(array.array[0]).toBe(first);
            flat[0] = Complex.create(99);
            Complex.realSet(first, 10);
            expect(values(array)).toEqual([10, 2, 3, 4]);
        });
    });

    describe('Constructor callbacks', () => {
        it('calls the fill callback with one-based coordinates in presentation row order across pages', () => {
            let sequence = 0;
            const fill = jest.fn((..._coordinates: number[]) => Complex.create(++sequence));
            const array = new MultiArray([2, 3, 2], fill);

            expect(fill.mock.calls).toEqual([
                [1, 1, 1],
                [1, 2, 1],
                [1, 3, 1],
                [2, 1, 1],
                [2, 2, 1],
                [2, 3, 1],
                [1, 1, 2],
                [1, 2, 2],
                [1, 3, 2],
                [2, 1, 2],
                [2, 2, 2],
                [2, 3, 2],
            ]);
            expect(values(array)).toEqual([1, 4, 2, 5, 3, 6, 7, 10, 8, 11, 9, 12]);
        });

        it('preserves the original callback rank even when trailing singleton dimensions are normalized', () => {
            const fill = jest.fn((..._coordinates: number[]) => Complex.one());
            const array = new MultiArray([2, 2, 1, 1], fill);

            expect(array.dimension).toEqual([2, 2]);
            expect(fill.mock.calls).toEqual([
                [1, 1, 1, 1],
                [1, 2, 1, 1],
                [2, 1, 1, 1],
                [2, 2, 1, 1],
            ]);
        });

        it('adopts callback results directly while copying scalar object fills', () => {
            const shared = Complex.one();
            const callbackFilled = new MultiArray([2, 2], () => shared);
            const scalarFilled = new MultiArray([2, 2], shared);

            for (const value of MultiArray.linearize(callbackFilled)) expect(value).toBe(shared);
            for (const value of MultiArray.linearize(scalarFilled)) expect(value).not.toBe(shared);
            expect(scalarFilled.array[MultiArrayStorage.rowColumnIndex(scalarFilled.dimension, 0, 0)]).not.toBe(
                scalarFilled.array[MultiArrayStorage.rowColumnIndex(scalarFilled.dimension, 1, 0)],
            );
            Complex.realSet(shared, 9);
            expect(values(callbackFilled)).toEqual([9, 9, 9, 9]);
            expect(values(scalarFilled)).toEqual([1, 1, 1, 1]);
        });

        it.each([{ dimension: [0, 3] }, { dimension: [2, 0, 2] }, { dimension: [2, 3, 0] }])('does not invoke a fill callback for empty dimensions $dimension', ({ dimension }) => {
            const fill = jest.fn(() => Complex.one());
            const array = new MultiArray(dimension, fill);
            expect(array.dimension).toEqual(dimension);
            expect(fill).not.toHaveBeenCalled();
        });

        it('propagates the original thrown value and stops after the failing coordinate', () => {
            const failure = new Error('fill stopped');
            const seen: number[][] = [];
            const error = thrownBy(
                () =>
                    new MultiArray([2, 3, 2], (...coordinates) => {
                        seen.push(coordinates);
                        if (seen.length === 4) throw failure;
                        return Complex.one();
                    }),
            );

            expect(error).toBe(failure);
            expect(seen).toEqual([
                [1, 1, 1],
                [1, 2, 1],
                [1, 3, 1],
                [2, 1, 1],
            ]);
        });
    });

    describe('Raw map callbacks', () => {
        it('passes the original value column index and borrowed row descriptor without a receiver', () => {
            const array = pages(),
                calls: Array<[ElementType, number, VectorRef<ElementType>]> = [],
                receivers: unknown[] = [];
            const result = MultiArray.rawMap(array, function (this: unknown, value, column, row) {
                receivers.push(this);
                calls.push([value, column, row]);
                return value;
            });
            expect(calls.map(([value, column]) => [real(value), column])).toEqual([
                [1, 0],
                [3, 1],
                [5, 2],
                [2, 0],
                [4, 1],
                [6, 2],
                [7, 0],
                [9, 1],
                [11, 2],
                [8, 0],
                [10, 1],
                [12, 2],
            ]);
            calls.forEach(([value, column, row], i) => {
                expect(row.data).toBe(array.array);
                expect(row.increment).toBe(2);
                expect(row.length).toBe(3);
                expect(row.data[row.offset + column * row.increment]).toBe(value);
                expect(row).toBe(calls[Math.floor(i / 3) * 3][2]);
            });
            expect(receivers.every((value) => value === undefined)).toBe(true);
            expect(result.array).not.toBe(array.array);
            result.array.forEach((value, i) => expect(value).toBe(array.array[i]));
        });

        it.each([
            {
                method: 'rawMapRowColumn' as const,
                expected: [
                    [1, 0, 0],
                    [3, 0, 1],
                    [5, 0, 2],
                    [2, 1, 0],
                    [4, 1, 1],
                    [6, 1, 2],
                    [7, 2, 0],
                    [9, 2, 1],
                    [11, 2, 2],
                    [8, 3, 0],
                    [10, 3, 1],
                    [12, 3, 2],
                ],
            },
            {
                method: 'rawMapLinearIndex' as const,
                expected: [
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
            },
        ])('preserves the visit order across presentation rows and exact argument list of $method', ({ method, expected }) => {
            const array = pages();
            const callback = jest.fn((value: ElementType, ..._coordinates: Array<number | undefined>) => value);
            const result = MultiArray[method](array, callback);

            expect(callback.mock.calls.map(([value, ...coordinates]) => [real(value), ...coordinates])).toEqual(expected);
            expect(result.dimension).toEqual([2, 3, 2]);
            array.array.forEach((value, i) => expect(result.array[i]).toBe(value));
        });

        it('observes edits to upcoming row slots but ignores elements appended after row traversal starts', () => {
            const array = MultiArray.firstRow([Complex.one(), Complex.two(), Complex.create(3)]);
            const seen: number[] = [];
            const result = MultiArray.rawMap(array, (value: ElementType, index: number, row: VectorRef<ElementType>) => {
                seen.push(real(value));
                if (index === 0) {
                    row.data[row.offset + row.increment] = Complex.create(20);
                    row.data.push(Complex.create(4));
                }
                return value;
            });

            expect(seen).toEqual([1, 20, 3]);
            expect(array.array.map(real)).toEqual([1, 20, 3, 4]);
            expect(result.array.map(real)).toEqual([1, 20, 3]);
            expect(array.dimension).toEqual([1, 3]);
        });

        it('distinguishes absent slots from explicit undefined and null in the callback traversal', () => {
            const array = MultiArray.firstRow([Complex.one(), Complex.two(), undefined, null]);
            delete array.array[MultiArrayStorage.rowColumnIndex(array.dimension, 0, 1)];
            const callback = jest.fn((_value: ElementType, index: number) => Complex.create(index));
            const result = MultiArray.rawMap(array, callback);

            expect(callback.mock.calls.map(([value, index]) => [value === undefined ? 'undefined' : value === null ? 'null' : real(value), index])).toEqual([
                [1, 0],
                ['undefined', 2],
                ['null', 3],
            ]);
            expect(result.array).toHaveLength(4);
            expect(1 in result.array).toBe(false);
            expect(real(result.array[MultiArrayStorage.rowColumnIndex(result.dimension, 0, 2)])).toBe(2);
            expect(real(result.array[MultiArrayStorage.rowColumnIndex(result.dimension, 0, 3)])).toBe(3);
        });

        it('keeps traversing the captured linear storage if the callback replaces the public array', () => {
            const array = matrix([
                [1, 3],
                [2, 4],
            ]);
            const captured = array.array;
            const replacement = [10, 20, 30, 40].map((value) => Complex.create(value));
            const seen: number[] = [];
            const result = MultiArray.rawMap(array, (value: ElementType) => {
                seen.push(real(value));
                if (seen.length === 1) array.array = replacement;
                return value;
            });

            expect(seen).toEqual([1, 3, 2, 4]);
            expect(array.array).toBe(replacement);
            expect(values(array)).toEqual([10, 20, 30, 40]);
            expect(values(result)).toEqual([1, 2, 3, 4]);
            expect(result.array[MultiArrayStorage.rowColumnIndex(result.dimension, 0, 0)]).toBe(captured[0]);
        });

        it.each(['rawMap', 'rawMapRowColumn', 'rawMapLinearIndex'] as const)('%s stops at the original exception without rolling back callback side effects', (method) => {
            const array = pages();
            const failure = new Error('map stopped');
            const seen: number[] = [];
            const error = thrownBy(() =>
                MultiArray[method](array, (value: ElementType) => {
                    const number = real(value);
                    seen.push(number);
                    if (number === 5) throw failure;
                    Complex.realSet(numeric(value), number + 100);
                    return value;
                }),
            );

            expect(error).toBe(failure);
            expect(seen).toEqual([1, 3, 5]);
            expect(values(array)).toEqual([101, 2, 103, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
        });
    });

    describe('Dimension and reduction callbacks', () => {
        it.each([
            {
                dimension: 0,
                expected: [
                    [1, 0, 0, 0],
                    [2, 1, 1, 0],
                    [3, 0, 0, 1],
                    [4, 1, 1, 1],
                    [5, 0, 0, 2],
                    [6, 1, 1, 2],
                    [7, 0, 2, 0],
                    [8, 1, 3, 0],
                    [9, 0, 2, 1],
                    [10, 1, 3, 1],
                    [11, 0, 2, 2],
                    [12, 1, 3, 2],
                ],
            },
            {
                dimension: 1,
                expected: [
                    [1, 0, 0, 0],
                    [3, 1, 0, 1],
                    [5, 2, 0, 2],
                    [2, 0, 1, 0],
                    [4, 1, 1, 1],
                    [6, 2, 1, 2],
                    [7, 0, 2, 0],
                    [9, 1, 2, 1],
                    [11, 2, 2, 2],
                    [8, 0, 3, 0],
                    [10, 1, 3, 1],
                    [12, 2, 3, 2],
                ],
            },
            {
                dimension: 2,
                expected: [
                    [1, 0, 0, 0],
                    [7, 1, 2, 0],
                    [2, 0, 1, 0],
                    [8, 1, 3, 0],
                    [3, 0, 0, 1],
                    [9, 1, 2, 1],
                    [4, 0, 1, 1],
                    [10, 1, 3, 1],
                    [5, 0, 0, 2],
                    [11, 1, 2, 2],
                    [6, 0, 1, 2],
                    [12, 1, 3, 2],
                ],
            },
            {
                dimension: 3,
                expected: [
                    [1, 0, 0, 0],
                    [3, 0, 0, 1],
                    [5, 0, 0, 2],
                    [2, 0, 1, 0],
                    [4, 0, 1, 1],
                    [6, 0, 1, 2],
                    [7, 0, 2, 0],
                    [9, 0, 2, 1],
                    [11, 0, 2, 2],
                    [8, 0, 3, 0],
                    [10, 0, 3, 1],
                    [12, 0, 3, 2],
                ],
            },
        ])('passes the dimension coordinate, presentation row index across pages, and column index for dimension $dimension', ({ dimension, expected }) => {
            const array = pages();
            const callback = jest.fn((element: ElementType, _dimension: number, _row: number, _column: number) => element);
            const result = MultiArray.alongDimensionMap(dimension, array, callback);

            expect(callback.mock.calls.map(([element, ...coordinates]) => [real(element), ...coordinates])).toEqual(expected);
            expect(result.dimension).toEqual([2, 3, 2]);
            array.array.forEach((value, i) => expect(result.array[i]).toBe(value));
        });

        it('propagates an alongDimensionMap exception after the already performed side effects', () => {
            const array = pages();
            const failure = new Error('dimension map stopped');
            const seen: number[] = [];
            const error = thrownBy(() =>
                MultiArray.alongDimensionMap(2, array, (element) => {
                    const number = real(element);
                    seen.push(number);
                    if (number === 7) throw failure;
                    Complex.realSet(numeric(element), 100);
                    return element;
                }),
            );

            expect(error).toBe(failure);
            expect(seen).toEqual([1, 7]);
            expect(values(array)).toEqual([100, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
        });

        it('reduces each dimension step across all slices and reports a slice index rather than a step index', () => {
            const array = pages();
            const seen: number[][] = [];
            const result = MultiArray.reduce(1, array, (previous, current, index) => {
                seen.push([real(previous), real(current), index!]);
                return Complex.create(real(previous) + real(current));
            });

            expect(seen).toEqual([
                [1, 3, 0],
                [2, 4, 1],
                [7, 9, 2],
                [8, 10, 3],
                [4, 5, 0],
                [6, 6, 1],
                [16, 11, 2],
                [18, 12, 3],
            ]);
            expect(MultiArray.isInstanceOf(result)).toBe(true);
            expect((result as MultiArray).dimension).toEqual([2, 1, 2]);
            expect(values(result as MultiArray)).toEqual([9, 12, 27, 30]);
        });

        it('reuses the supplied mutable initial accumulator across slices and retains returned object identity', () => {
            const array = matrix([
                [1, 3],
                [2, 4],
            ]);
            const initial = Complex.zero();
            const seen: number[][] = [];
            const result = MultiArray.reduce(
                0,
                array,
                (previous, current, index) => {
                    expect(previous).toBe(initial);
                    seen.push([real(previous), real(current), index!]);
                    Complex.realSet(numeric(previous), real(previous) + real(current));
                    return previous;
                },
                initial,
            ) as MultiArray;

            expect(seen).toEqual([
                [0, 1, 0],
                [1, 3, 1],
                [4, 2, 0],
                [6, 4, 1],
            ]);
            expect(result.array[MultiArrayStorage.rowColumnIndex(result.dimension, 0, 0)]).toBe(initial);
            expect(result.array[MultiArrayStorage.rowColumnIndex(result.dimension, 0, 1)]).toBe(initial);
            expect(values(result)).toEqual([10, 10]);
            expect(values(array)).toEqual([1, 2, 3, 4]);
        });

        it('does not invoke a reducer on singleton or absent axes and preserves the existing aliasing distinctions', () => {
            const array = MultiArray.toColumnVector([Complex.one(), Complex.two()]);
            const callback = jest.fn((previous: ElementType, _current: ElementType) => previous);
            const singleton = MultiArray.reduce(1, array, callback) as MultiArray;
            const absent = MultiArray.reduce(2, array, callback);

            expect(callback).not.toHaveBeenCalled();
            expect(singleton).not.toBe(array);
            expect(singleton.array[MultiArrayStorage.rowColumnIndex(singleton.dimension, 0, 0)]).toBe(array.array[MultiArrayStorage.rowColumnIndex(array.dimension, 0, 0)]);
            expect(singleton.array[MultiArrayStorage.rowColumnIndex(singleton.dimension, 1, 0)]).toBe(array.array[MultiArrayStorage.rowColumnIndex(array.dimension, 1, 0)]);
            expect(absent).toBe(array);
        });

        it('passes through a reduction exception without restoring an already mutated initial value', () => {
            const array = matrix([
                [1, 3],
                [2, 4],
            ]);
            const initial = Complex.zero();
            const failure = new Error('reduce stopped');
            const seen: number[] = [];
            const error = thrownBy(() =>
                MultiArray.reduce(
                    0,
                    array,
                    (previous, current) => {
                        seen.push(real(current));
                        if (seen.length === 2) throw failure;
                        Complex.realSet(numeric(previous), real(previous) + real(current));
                        return previous;
                    },
                    initial,
                ),
            );

            expect(error).toBe(failure);
            expect(seen).toEqual([1, 3]);
            expect(real(initial)).toBe(1);
        });

        it('uses one-based explicit dimensions when a reduceFactory reducer invokes the same callback', () => {
            const callback = jest.fn((previous: ElementType, current: ElementType, _index?: number) => Complex.create(real(previous) + real(current)));
            const reduce = MultiArray.reduceFactory(callback, 'reduce');
            const result = reduce(
                matrix([
                    [1, 3],
                    [2, 4],
                ]),
                Complex.two(),
            ) as MultiArray;

            expect(callback.mock.calls.map(([previous, current, index]) => [real(previous), real(current), index])).toEqual([
                [1, 3, 0],
                [2, 4, 1],
            ]);
            expect(result.dimension).toEqual([2, 1]);
            expect(values(result)).toEqual([4, 6]);
        });

        it.each([false, true])('resets cumulative callbacks per slice, without a callback index (initial=%s)', (withInitial) => {
            const array = matrix([
                [1, 3],
                [2, 4],
            ]);
            const callback = jest.fn((previous: ElementType, current: ElementType) => Complex.create(real(previous) + real(current)));
            const cumulative = MultiArray.reduceFactory(callback, 'cumulative', withInitial ? Complex.create(10) : undefined);
            const result = cumulative(array) as MultiArray;

            expect(callback.mock.calls.map(([previous, current]) => [real(previous), real(current)])).toEqual(
                withInitial
                    ? [
                          [10, 1],
                          [11, 2],
                          [10, 3],
                          [13, 4],
                      ]
                    : [
                          [1, 2],
                          [3, 4],
                      ],
            );
            for (const call of callback.mock.calls) expect(call).toHaveLength(2);
            expect(values(result)).toEqual(withInitial ? [11, 13, 13, 17] : [1, 3, 3, 7]);
            expect(result.array[MultiArrayStorage.rowColumnIndex(result.dimension, 0, 0)]).toBe(
                withInitial ? callback.mock.results[0].value : array.array[MultiArrayStorage.rowColumnIndex(array.dimension, 0, 0)],
            );
            expect(result.array[MultiArrayStorage.rowColumnIndex(result.dimension, 1, 1)]).toBe(callback.mock.results[callback.mock.results.length - 1].value);
        });
    });

    describe('Broadcast callbacks', () => {
        it('visits broadcasted pairs in logical column-major order and stores returned references directly', () => {
            const left = new MultiArray(
                [2, 1, 2],
                [[1], [2], [3], [4]].map((row) => row.map((value) => Complex.create(value))),
            );
            const right = matrix([[10, 20, 30]]);
            const callback = jest.fn((a: ElementType, _b: ElementType) => a);
            const result = MultiArray.mapBroadcasted(left, right, 'contract', callback);

            expect(callback.mock.calls.map(([a, b]) => [real(a), real(b)])).toEqual([
                [1, 10],
                [2, 10],
                [1, 20],
                [2, 20],
                [1, 30],
                [2, 30],
                [3, 10],
                [4, 10],
                [3, 20],
                [4, 20],
                [3, 30],
                [4, 30],
            ]);
            const linear = MultiArray.linearize(result);
            callback.mock.calls.forEach(([a, b], index) => {
                expect(callback.mock.calls[index]).toHaveLength(2);
                expect(linear[index]).toBe(a);
                expect(b).toBe(right.array[MultiArrayStorage.rowColumnIndex(right.dimension, 0, Math.floor((index % 6) / 2))]);
            });
            expect(result.dimension).toEqual([2, 3, 2]);
            expect(result.array[MultiArrayStorage.rowColumnIndex(result.dimension, 0, 0)]).toBe(left.array[MultiArrayStorage.rowColumnIndex(left.dimension, 0, 0)]);
            expect(result.array[MultiArrayStorage.rowColumnIndex(result.dimension, 0, 1)]).toBe(left.array[MultiArrayStorage.rowColumnIndex(left.dimension, 0, 0)]);
        });

        it('reads replacement input storage on later callbacks instead of traversing captured source rows', () => {
            const left = matrix([
                [1, 3],
                [2, 4],
            ]);
            const right = matrix([[10]]);
            const seen: number[][] = [];
            const result = MultiArray.mapBroadcasted(left, right, 'contract', (a, b) => {
                seen.push([real(a), real(b)]);
                if (seen.length === 1) {
                    left.array = [100, 200, 300, 400].map((value) => Complex.create(value));
                    right.array = [Complex.create(20)];
                }
                return a;
            });

            expect(seen).toEqual([
                [1, 10],
                [200, 20],
                [300, 20],
                [400, 20],
            ]);
            expect(values(result)).toEqual([1, 200, 300, 400]);
        });

        it('propagates the original callback exception and does not replay or roll back earlier calls', () => {
            const left = matrix([
                [1, 3],
                [2, 4],
            ]);
            const failure = new Error('broadcast stopped');
            const seen: number[] = [];
            const error = thrownBy(() =>
                MultiArray.mapBroadcasted(left, matrix([[10]]), 'contract', (a) => {
                    const number = real(a);
                    seen.push(number);
                    if (number === 3) throw failure;
                    Complex.realSet(numeric(a), number + 100);
                    return a;
                }),
            );

            expect(error).toBe(failure);
            expect(seen).toEqual([1, 2, 3]);
            expect(values(left)).toEqual([101, 102, 3, 4]);
        });

        it('does not invoke callbacks for empty results or incompatible shapes', () => {
            const callback = jest.fn((a: ElementType, _b: ElementType) => a);
            const empty = MultiArray.mapBroadcasted(new MultiArray([0, 3]), matrix([[1, 2, 3]]), 'contract', callback);
            expect(empty.dimension).toEqual([0, 3]);
            expect(callback).not.toHaveBeenCalled();

            const error = thrownBy(() => MultiArray.mapBroadcasted(new MultiArray([2, 2]), new MultiArray([3, 2]), 'contract', callback));
            expect(error).toBeInstanceOf(EvalError);
            expect((error as Error).message).toBe('contract: nonconformant arguments (op1 is 2x2, op2 is 3x2).');
            expect(callback).not.toHaveBeenCalled();
        });
    });
});
