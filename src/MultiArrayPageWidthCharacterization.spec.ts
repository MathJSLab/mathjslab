import { Complex, type ComplexType } from './Complex';
import { CharString } from './CharString';
import { MultiArray, type ElementType } from './MultiArray';
import { MultiArrayStorage } from './MultiArrayStorage';
import { RuntimeValueCodec, type EncodedRuntimeValue } from './RuntimeValueCodec';
import { RuntimeValue } from './RuntimeValue';

// Rejection is implemented only at row-import boundaries. Public mutations and
// independent presentation extents retain their existing contracts without a
// second addressing regime. Retired fixtures are recorded in numeric-array-model.md.
type Specimen = {
    name: string;
    shape: number[];
    row: number;
    kind?: 'hole' | 'undefined' | 'cell';
    normalized?: number[];
    inputRows?: number;
};
const specimens: Specimen[] = [
    { name: 'first row in 3-D', shape: [2, 1, 2], row: 0 },
    { name: 'last row in 4-D', shape: [2, 1, 1, 2], row: 3 },
    { name: 'middle row in 5-D', shape: [1, 2, 2, 1, 2], row: 2 },
    { name: 'last row in 6-D', shape: [1, 1, 2, 1, 1, 2], row: 3 },
    { name: 'normalized N-D rank', shape: [2, 1, 2, 1, 1], normalized: [2, 1, 2], row: 1 },
    { name: 'zero second dimension', shape: [2, 0, 2], row: 0 },
    { name: 'empty higher dimension with supplied rows', shape: [2, 1, 0], inputRows: 4, row: 0 },
    { name: 'sparse overwide extent', shape: [2, 1, 2], row: 0, kind: 'hole' },
    { name: 'explicit undefined beyond width', shape: [2, 1, 2], row: 0, kind: 'undefined' },
    { name: 'heterogeneous cell input', shape: [2, 1, 2], row: 0, kind: 'cell' },
];
const rowsFor = (specimen: Specimen): ElementType[][] => {
    const count = specimen.inputRows ?? specimen.shape[0] * specimen.shape.slice(2).reduce((a, b) => a * b, 1);
    const rows: ElementType[][] = Array.from({ length: count }, (_, r) => Array.from({ length: specimen.shape[1] }, (_, c) => Complex.create(r + c * count + 1)));
    if (specimen.kind === 'hole') rows[specimen.row].length++;
    else rows[specimen.row].push(specimen.kind === 'undefined' ? undefined : specimen.kind === 'cell' ? CharString.create('overflow', "'") : Complex.create(99));
    return rows;
};
const real = (value: ElementType): number => Complex.realToNumber(value as ComplexType);
const wire = (value: MultiArray): (number | string)[] => {
    const encoded = RuntimeValueCodec.encode(value);
    if (encoded.type !== 'array') throw new Error('Expected array wire fixture');
    if (encoded.packed) return Array.from(encoded.packed.real);
    return encoded.values!.map((item) => {
        if (item.type === 'complex') return Number(item.real);
        if (item.type === 'char') return item.value;
        throw new Error('Unexpected payload in wire fixture');
    });
};
const mutationFixture = (mode: 'later' | 'self' | 'earlier') => {
    const events: string[] = [];
    let rows: ElementType[][];
    const element = (n: number, action?: () => void): ElementType => ({
        type: 1,
        copy: () => {
            events.push('copy:' + n);
            action?.();
            return Complex.create(n);
        },
    });
    rows = [
        [
            element(1, () => {
                if (mode === 'later') rows[1].push(element(9));
                if (mode === 'self') rows[0].push(element(9));
            }),
        ],
        [
            element(3, () => {
                if (mode === 'earlier') rows[0].push(element(9));
            }),
        ],
        [element(4)],
        [element(5)],
    ];
    return { rows, events };
};

// Run in beforeEach, where Jest does not invert unexpected hook failures.
// Fixture preparation stays outside this observer so even fixture RangeErrors
// cannot masquerade as the approved production rejection.
const observesRangeError = (action: () => unknown): boolean => {
    try {
        action();
        return false;
    } catch (error) {
        if (error instanceof RangeError) return true;
        throw error;
    }
};

// Observe the real validator, so an unrelated fixture/getter RangeError cannot
// satisfy a width-rejection assertion.
const expectWidthRejection = (action: () => unknown, row: number, columns: number, allowed: number): void => {
    const validation = jest.spyOn(MultiArrayStorage, 'validateRowWidth');
    let caught: unknown;
    try {
        try {
            action();
        } catch (error) {
            caught = error;
        }
        expect(caught).toBeInstanceOf(RangeError);
        expect((caught as Error).message).toBe('MultiArray: row ' + (row + 1) + ' has ' + columns + ' columns; expected at most ' + allowed + '.');
        expect(validation.mock.results.some((result) => result.type === 'throw' && result.value === caught)).toBe(true);
    } finally {
        validation.mockRestore();
    }
};

describe.each(['number', 'decimal'] as const)('Stage 2B page-width characterization (%s)', (backend) => {
    let previous: typeof Complex.engine;
    beforeEach(() => {
        previous = Complex.engine;
        Complex.engine = backend;
    });
    afterEach(() => {
        Complex.engine = previous;
    });

    describe('Supported row extents without alternate page widths', () => {
        it.each([
            [2, 1],
            [2, 1, 1, 1],
        ])('retains overwide 2-D presentation extents through public helpers for %j', (...shape) => {
            const rows = [[Complex.one(), Complex.create(9)], [Complex.two()]];
            const M = MultiArray.firstRow(rows[0]);
            MultiArray.appendRow(M, rows[1]);
            // Public shape/storage mutations remain supported independently of row imports.
            M.dimension = new MultiArray(shape).dimension;
            M.array.length = 3;
            expect(M.dimension).toEqual([2, 1]);
            expect(M.array.map(real)).toEqual([1, 2, 9]);
            expect(Object.keys(M.array)).toEqual(['0', '1', '2']);
            expect(M.array[0]).toBe(rows[0][0]);
            expect(MultiArrayStorage.rowLengths(M)).toEqual([2, 1]);
            expect(MultiArray.linearLength(M)).toBe(3);
            expect(MultiArray.linearize(M).map(real)).toEqual([1, 2, 9]);
            expect(MultiArrayStorage.matrix(M, 1).offset).toBe(2);
            expect(wire(M)).toEqual([1, 9, 2]);
        });

        it.each(['self', 'earlier'] as const)('preserves the existing row-extent interpretation after a captured %s extension', (mode) => {
            const fixture = mutationFixture(mode);
            // Native map captures each row's interval before its payload copy mutates it.
            // The resulting rows are in range; only their final presentation extents differ.
            const captured = fixture.rows.map((row) => row.map((element) => RuntimeValue.copy(element)));
            const M = new MultiArray([2, 1, 2], captured);
            MultiArrayStorage.recordRowLengths(
                M,
                fixture.rows.map((row) => row.length),
            );
            expect(fixture.events).toEqual(['copy:1', 'copy:3', 'copy:4', 'copy:5']);
            expect(M.array.map(real)).toEqual([1, 3, 4, 5]);
            expect(MultiArrayStorage.rowLengths(M)).toEqual([2, 1, 1, 1]);
            expect(MultiArrayStorage.getLinear(M, 2)).toBe(M.array[2]);
            expect(wire(M)).toEqual([1, 4, 3, 4, 5]);
        });

        it('copies row extents without introducing a second address interpretation', () => {
            const first = Complex.one(),
                second = Complex.two(),
                tail = Complex.create(9);
            const M = MultiArray.firstRow([first, tail]);
            MultiArray.appendRow(M, [second]);
            M.dimension[1] = 1;
            M.array.length = 3;
            const copied = MultiArray.copy(M);
            const mapped = MultiArray.rawMap(M, (element) => element);
            for (const value of [M, copied, mapped]) {
                expect(value.array.map(real)).toEqual([1, 2, 9]);
                expect(MultiArrayStorage.rowLengths(value)).toEqual([2, 1]);
                expect(MultiArray.linearLength(value)).toBe(value.array.length);
                expect(MultiArrayStorage.getLinear(value, 2)).toBe(value.array[2]);
                expect(MultiArrayStorage.matrix(value, 1).offset).toBe(2);
                expect(wire(value)).toEqual([1, 9, 2]);
            }
            expect(copied.array).not.toBe(M.array);
            expect(copied.array[0]).not.toBe(first);
            expect(mapped.array).not.toBe(M.array);
            expect(mapped.array[0]).toBe(first);
            const borrowed = MultiArrayStorage.matrix(M, 1),
                previous = M.array;
            M.array = M.array.slice();
            expect(M.array).toEqual(previous);
            expect(M.array[0]).toBe(first);
            expect(MultiArrayStorage.rowLengths(M)).toBeUndefined();
            expect(MultiArrayStorage.getLinear(M, 2)).toBe(tail);
            expect(MultiArrayStorage.matrix(M, 1).offset).toBe(2);
            expect(borrowed.data).toBe(previous);
            expect(borrowed.offset).toBe(2);
            expect(wire(M)).toEqual([1, 2, 9]);
        });
    });

    describe('Approved RangeError rejection at row-import boundaries', () => {
        for (const specimen of specimens) {
            describe('must reject ' + specimen.name, () => {
                let rejected: boolean;
                beforeEach(() => {
                    const rows = rowsFor(specimen);
                    rejected = observesRangeError(() => new MultiArray(specimen.shape, rows, specimen.kind === 'cell'));
                });
                it('requires RangeError', () => {
                    expect(rejected).toBe(true);
                });
            });
        }
        describe('must reject an overwide internal row import', () => {
            let rejected: boolean;
            beforeEach(() => {
                const M = new MultiArray([2, 1, 2]);
                const rows = [[1, 9], [2], [3], [4]].map((row) => row.map((n) => Complex.create(n)));
                rejected = observesRangeError(() => MultiArrayStorage.assignRows(M, rows));
            });
            it('requires RangeError', () => {
                expect(rejected).toBe(true);
            });
        });
        for (const mode of ['later', 'self', 'earlier'] as const) {
            describe('must reject an observed ' + mode + ' row extension', () => {
                let rejected: boolean;
                beforeEach(() => {
                    const fixture = mutationFixture(mode);
                    // Error message, atomicity and failure-time traces remain unspecified.
                    rejected = observesRangeError(() => new MultiArray([2, 1, 2], fixture.rows));
                });
                it('requires RangeError', () => {
                    expect(rejected).toBe(true);
                });
            });
        }
    });

    describe('Observed widths during row import', () => {
        it('rejects a constructor row whose forEach snapshot exceeds its first observed width', () => {
            const copy = jest.fn(() => Complex.create(99));
            let reads = 0;
            const row = new Proxy<ElementType[]>([Complex.one(), { type: 1, copy }], {
                get(target, key, receiver) {
                    if (key === 'length') return ++reads === 2 ? 2 : 1;
                    return Reflect.get(target, key, receiver);
                },
            });
            expect(() => new MultiArray([1, 1, 2], [row, [Complex.two()]])).toThrow(RangeError);
            expect(copy).not.toHaveBeenCalled();
        });

        it('rejects an internal import as soon as a loop length observation exceeds the width', () => {
            const excessRead = jest.fn();
            let reads = 0;
            const row = new Proxy([Complex.one(), Complex.create(99)], {
                get(target, key, receiver) {
                    if (key === 'length') return ++reads === 3 ? 2 : 1;
                    if (key === '1') excessRead();
                    return Reflect.get(target, key, receiver);
                },
            });
            const M = new MultiArray([1, 1, 2]);
            expect(() => MultiArrayStorage.assignRows(M, [row, [Complex.two()]])).toThrow(RangeError);
            expect(excessRead).not.toHaveBeenCalled();
        });
    });

    describe('Captured standard row visitation', () => {
        it.each([
            { name: 'a transient hole', kind: 'hole', shape: [1, 1, 2], row: 0, extent: 2 },
            { name: 'a transient present element', kind: 'present', shape: [1, 1, 2], row: 0, extent: 2 },
            { name: 'transient explicit undefined', kind: 'undefined', shape: [1, 1, 2], row: 0, extent: 2 },
            { name: 'a transient inherited element', kind: 'inherited', shape: [1, 1, 2], row: 0, extent: 2 },
            { name: 'an entirely absent excess interval', kind: 'hole', shape: [1, 1, 2], row: 0, extent: 4 },
            { name: 'a transient hole in a later page', kind: 'hole', shape: [1, 1, 2], row: 1, extent: 2 },
            { name: 'a transient hole in rank five', kind: 'hole', shape: [1, 1, 2, 1, 2], row: 2, extent: 2 },
            { name: 'an observable excess getter', kind: 'getter', shape: [1, 1, 2], row: 0, extent: 2 },
            { name: 'a hole whose Get would throw', kind: 'guarded-hole', shape: [1, 1, 2], row: 0, extent: 2 },
        ])('rejects $name at the first excess position', (specimen) => {
            const events: string[] = [];
            const excessCopy = jest.fn(() => Complex.create(99));
            const first: ElementType = {
                type: 1,
                copy: () => {
                    events.push('copy:0');
                    return Complex.one();
                },
            };
            const raw: ElementType[] = [first];
            raw.length = specimen.extent;
            const excess: ElementType = { type: 1, copy: excessCopy };
            if (specimen.kind === 'present') raw[1] = excess;
            if (specimen.kind === 'undefined') raw[1] = undefined;
            if (specimen.kind === 'inherited') {
                const prototype: object = Object.create(Array.prototype);
                Object.defineProperty(prototype, '1', { value: excess, configurable: true });
                Object.setPrototypeOf(raw, prototype);
            }
            if (specimen.kind === 'getter') {
                Object.defineProperty(raw, '1', {
                    configurable: true,
                    get: () => {
                        events.push('getter:1');
                        return excess;
                    },
                });
            }
            const unexpectedGet = new Error('an absent position must not be read');
            let reads = 0;
            const row = new Proxy(raw, {
                get(target, key, receiver) {
                    if (key === 'length') {
                        const length = ++reads === 2 ? specimen.extent : 1;
                        events.push('length:' + length);
                        return length;
                    }
                    if (key === '0' || key === '1') {
                        events.push('get:' + key);
                        if (key === '1' && specimen.kind === 'guarded-hole') throw unexpectedGet;
                    }
                    return Reflect.get(target, key, receiver);
                },
                has(target, key) {
                    events.push('has:' + String(key));
                    return Reflect.has(target, key);
                },
            });
            const count = specimen.shape[0] * specimen.shape.slice(2).reduce((a, b) => a * b, 1);
            const rows = Array.from({ length: count }, () => [Complex.two()] as ElementType[]);
            rows[specimen.row] = row;
            expectWidthRejection(() => new MultiArray(specimen.shape, rows), specimen.row, 2, 1);
            const present = ['present', 'undefined', 'inherited', 'getter'].includes(specimen.kind);
            expect(events).toEqual([
                'length:1',
                'length:' + specimen.extent,
                'has:0',
                'get:0',
                'copy:0',
                'has:1',
                ...(present ? ['get:1'] : []),
                ...(specimen.kind === 'getter' ? ['getter:1'] : []),
            ]);
            expect(excessCopy).not.toHaveBeenCalled();
            expect(reads).toBe(2);
        });

        it.each(['initial length', 'captured length', 'first getter', 'first copy', 'excess has', 'excess getter'] as const)(
            'preserves the identity and precedence of a sentinel from %s',
            (stage) => {
                const failure = new RangeError('sentinel:' + stage);
                const events: string[] = [];
                let reads = 0;
                const first: ElementType = {
                    type: 1,
                    copy: () => {
                        events.push('copy:0');
                        if (stage === 'first copy') throw failure;
                        return Complex.one();
                    },
                };
                const row = new Proxy<ElementType[]>([first, Complex.two()], {
                    get(target, key, receiver) {
                        if (key === 'length') {
                            events.push('length:' + ++reads);
                            if ((stage === 'initial length' && reads === 1) || (stage === 'captured length' && reads === 2)) throw failure;
                            return reads === 2 ? 2 : 1;
                        }
                        if (key === '0' || key === '1') {
                            events.push('get:' + key);
                            if ((stage === 'first getter' && key === '0') || (stage === 'excess getter' && key === '1')) throw failure;
                        }
                        return Reflect.get(target, key, receiver);
                    },
                    has(target, key) {
                        events.push('has:' + String(key));
                        if (stage === 'excess has' && key === '1') throw failure;
                        return Reflect.has(target, key);
                    },
                });
                let caught: unknown;
                try {
                    new MultiArray([1, 1, 2], [row, [Complex.create(3)]]);
                } catch (error) {
                    caught = error;
                }
                const trace = ['length:1', 'length:2', 'has:0', 'get:0', 'copy:0', 'has:1', 'get:1'];
                const last = { 'initial length': 1, 'captured length': 2, 'first getter': 4, 'first copy': 5, 'excess has': 6, 'excess getter': 7 }[stage];
                expect(caught).toBe(failure);
                expect(events).toEqual(trace.slice(0, last));
            },
        );

        it('propagates a captured-length conversion sentinel before any indexed access', () => {
            const failure = new Error('captured length conversion');
            const events: string[] = [];
            const capture = {
                [Symbol.toPrimitive](hint: string) {
                    events.push('convert:' + hint);
                    throw failure;
                },
            };
            let reads = 0;
            const row = new Proxy([Complex.one()], {
                get(target, key, receiver) {
                    if (key === 'length') {
                        events.push('length:' + ++reads);
                        return reads === 2 ? capture : 1;
                    }
                    if (key === '0') events.push('get:0');
                    return Reflect.get(target, key, receiver);
                },
                has(target, key) {
                    events.push('has:' + String(key));
                    return Reflect.has(target, key);
                },
            });
            let caught: unknown;
            try {
                new MultiArray([1, 1, 2], [row, [Complex.two()]]);
            } catch (error) {
                caught = error;
            }
            expect(caught).toBe(failure);
            expect(events).toEqual(['length:1', 'length:2', 'convert:number']);
            expect(reads).toBe(2);
        });

        it('preserves both copy-method getter consultations before executing the payload protocol', () => {
            const events: string[] = [];
            const copied = Complex.one();
            const value: ElementType = { type: 1 };
            Object.defineProperty(value, 'copy', {
                get: () => {
                    events.push('get:copy');
                    return () => {
                        events.push('call:copy');
                        return copied;
                    };
                },
            });
            const M = new MultiArray([1, 1, 2], [[value], [Complex.two()]]);
            expect(events).toEqual(['get:copy', 'get:copy', 'call:copy']);
            expect(M.array[0]).toBe(copied);
        });

        it('retains the first canonical write after an absent excess position rejects the constructor', () => {
            const copied = Complex.create(17);
            const raw: ElementType[] = [{ type: 1, copy: () => copied }];
            raw.length = 2;
            let reads = 0;
            const row = new Proxy(raw, {
                get(target, key, receiver) {
                    if (key === 'length') return ++reads === 2 ? 2 : 1;
                    return Reflect.get(target, key, receiver);
                },
            });
            const rows = jest.spyOn(MultiArrayStorage, 'row');
            try {
                expectWidthRejection(() => new MultiArray([1, 1, 2], [row, [Complex.two()]]), 0, 2, 1);
                expect(rows).toHaveBeenCalledTimes(1);
                const result = rows.mock.results[0];
                expect(result.type).toBe('return');
                const ref = result.value as { data: ElementType[]; offset: number };
                expect(ref.data[ref.offset]).toBe(copied);
                expect(Object.keys(ref.data)).toEqual(['0']);
                expect(ref.data).toHaveLength(2);
            } finally {
                rows.mockRestore();
            }
        });

        it.each(['own method', 'method getter', 'subclass override', 'proxy method lookup', 'inherited standard method'] as const)(
            'uses standard visitation without resolving the row %s',
            (kind) => {
                const failure = new Error('row.forEach must not be resolved or called');
                const method = jest.fn(() => {
                    throw failure;
                });
                class StandardRow extends Array<ElementType> {}
                class CustomRow extends Array<ElementType> {
                    public override forEach(): void {
                        method();
                    }
                }
                let row: ElementType[] = [Complex.one()];
                if (kind === 'own method') Object.defineProperty(row, 'forEach', { value: method });
                if (kind === 'method getter') Object.defineProperty(row, 'forEach', { get: method });
                if (kind === 'subclass override') {
                    row = new CustomRow();
                    row.push(Complex.one());
                }
                if (kind === 'inherited standard method') {
                    row = new StandardRow();
                    row.push(Complex.one());
                }
                if (kind === 'proxy method lookup') {
                    row = new Proxy(row, {
                        get(target, key, receiver) {
                            if (key === 'forEach') return method();
                            return Reflect.get(target, key, receiver);
                        },
                    });
                }
                const M = new MultiArray([1, 1, 2], [row, [Complex.two()]]);
                expect(M.array.map(real)).toEqual([1, 2]);
                expect(method).not.toHaveBeenCalled();
            },
        );

        it.each(['copy', 'getter'] as const)('uses live geometry after an earlier %s narrows the row', (stage) => {
            const dimensions = [1, 2, 2];
            const shape = dimensions.slice();
            shape.slice = () => dimensions;
            const events: string[] = [];
            const excessCopy = jest.fn(() => Complex.two());
            const raw: ElementType[] = [
                {
                    type: 1,
                    copy: () => {
                        events.push('copy:0');
                        if (stage === 'copy') dimensions[1] = 1;
                        return Complex.one();
                    },
                },
                { type: 1, copy: excessCopy },
            ];
            const row = new Proxy(raw, {
                get(target, key, receiver) {
                    if (key === '0' || key === '1') events.push('get:' + key);
                    if (key === '0' && stage === 'getter') dimensions[1] = 1;
                    return Reflect.get(target, key, receiver);
                },
            });
            expectWidthRejection(() => new MultiArray(shape, [row, [Complex.create(3)]]), 0, 2, 1);
            expect(events).toEqual(['get:0', 'copy:0', 'get:1']);
            expect(excessCopy).not.toHaveBeenCalled();
        });

        it('allows an earlier copy to widen live geometry before a captured excess position', () => {
            const dimensions = [1, 1, 2];
            const shape = dimensions.slice();
            shape.slice = () => dimensions;
            const first: ElementType = {
                type: 1,
                copy: () => {
                    dimensions[1] = 2;
                    return Complex.one();
                },
            };
            let reads = 0;
            const row = new Proxy<ElementType[]>([first, Complex.two()], {
                get(target, key, receiver) {
                    if (key === 'length') return ++reads === 2 ? 2 : 1;
                    return Reflect.get(target, key, receiver);
                },
            });
            const M = new MultiArray(shape, [row, [Complex.create(3)]]);
            expect(M.dimension).toBe(dimensions);
            expect(M.dimension).toEqual([1, 2, 2]);
            expect(M.array.map(real)).toEqual([1, 2, 3]);
            expect(reads).toBe(3);
        });

        it('consults live geometry after HasProperty on an absent position without reading the hole', () => {
            const events: string[] = [];
            let inHole = false;
            const dimensions = new Proxy([1, 2, 2], {
                get(target, key, receiver) {
                    if (inHole && key === '1') events.push('dimension:width');
                    return Reflect.get(target, key, receiver);
                },
            });
            const shape = [1, 2, 2];
            shape.slice = () => dimensions;
            const raw: ElementType[] = [Complex.one()];
            raw.length = 2;
            const row = new Proxy(raw, {
                has(target, key) {
                    if (key === '1') {
                        events.push('has:hole');
                        inHole = true;
                    }
                    return Reflect.has(target, key);
                },
                get(target, key, receiver) {
                    if (key === '1') throw new Error('hole Get is forbidden');
                    return Reflect.get(target, key, receiver);
                },
            });
            const later = new Proxy([Complex.two()], {
                get(target, key, receiver) {
                    if (key === 'length' && inHole) {
                        events.push('next:row');
                        inHole = false;
                    }
                    return Reflect.get(target, key, receiver);
                },
            });
            const M = new MultiArray(shape, [row, later]);
            expect(events).toEqual(['has:hole', 'dimension:width', 'next:row']);
            expect(1 in M.array).toBe(false);
            expect(M.dimension).toBe(dimensions);
        });

        it.each([
            { name: 'NaN', capture: NaN, count: 0 },
            { name: 'negative', capture: -3, count: 0 },
            { name: 'negative infinity', capture: -Infinity, count: 0 },
            { name: 'negative zero', capture: -0, count: 0 },
            { name: 'undefined', capture: undefined, count: 0 },
            { name: 'null', capture: null, count: 0 },
            { name: 'fractional number', capture: 1.9, count: 1 },
            { name: 'fractional string', capture: '2.9', count: 2 },
        ])('converts only the captured $name length for its stable visit interval', (specimen) => {
            const events: string[] = [];
            let reads = 0;
            const raw = [1, 2, 3].map((n) => ({
                type: 1,
                copy: () => {
                    events.push('copy:' + n);
                    return Complex.create(n);
                },
            }));
            const row = new Proxy(raw, {
                get(target, key, receiver) {
                    if (key === 'length') return ++reads === 2 ? specimen.capture : 1;
                    return Reflect.get(target, key, receiver);
                },
            });
            const M = new MultiArray([1, 3], [row]);
            expect(events).toEqual(Array.from({ length: specimen.count }, (_, i) => 'copy:' + (i + 1)));
            expect(Object.keys(M.array)).toEqual(Array.from({ length: specimen.count }, (_, i) => String(i)));
            expect(reads).toBe(3);
        });

        it('converts an object capture exactly once before checking indexed properties', () => {
            const events: string[] = [];
            const length = {
                [Symbol.toPrimitive](hint: string) {
                    events.push('convert:' + hint);
                    return 2.9;
                },
            };
            let reads = 0;
            const row = new Proxy([Complex.one(), Complex.two(), Complex.create(3)], {
                get(target, key, receiver) {
                    if (key === 'length') {
                        events.push('length:' + ++reads);
                        return reads === 2 ? length : 1;
                    }
                    return Reflect.get(target, key, receiver);
                },
                has(target, key) {
                    events.push('has:' + String(key));
                    return Reflect.has(target, key);
                },
            });
            const M = new MultiArray([1, 3], [row]);
            expect(events).toEqual(['length:1', 'length:2', 'convert:number', 'has:0', 'has:1', 'length:3']);
            expect(Object.keys(M.array)).toEqual(['0', '1']);
        });

        it.each([BigInt(2), Symbol('length')])('rejects an invalid captured length %s before visiting any property', (capture) => {
            let reads = 0;
            const has = jest.fn(() => true);
            const row = new Proxy([Complex.one()], {
                get(target, key, receiver) {
                    if (key === 'length') return ++reads === 2 ? capture : 1;
                    return Reflect.get(target, key, receiver);
                },
                has,
            });
            expect(() => new MultiArray([1, 1], [row])).toThrow(TypeError);
            expect(reads).toBe(2);
            expect(has).not.toHaveBeenCalled();
        });

        it.each([Infinity, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER + 1, 2 ** 32])('does not truncate a large captured interval %s to a 32-bit bound', (capture) => {
            const failure = new Error('stop safely at the first HasProperty');
            let reads = 0;
            const keys: PropertyKey[] = [];
            const row = new Proxy([Complex.one()], {
                get(target, key, receiver) {
                    if (key === 'length') return ++reads === 2 ? capture : 1;
                    return Reflect.get(target, key, receiver);
                },
                has(_target, key) {
                    keys.push(key);
                    throw failure;
                },
            });
            let caught: unknown;
            try {
                new MultiArray([1, 1], [row]);
            } catch (error) {
                caught = error;
            }
            expect(caught).toBe(failure);
            expect(keys).toEqual(['0']);
            expect(reads).toBe(2);
        });

        it.each(['replace', 'delete', 'append'] as const)('retains standard snapshot and presence effects when copy can %s a future position', (mode) => {
            const copied: number[] = [];
            const element = (n: number): ElementType => ({
                type: 1,
                copy: () => {
                    copied.push(n);
                    return Complex.create(n);
                },
            });
            const row: ElementType[] = [
                {
                    type: 1,
                    copy: () => {
                        copied.push(1);
                        if (mode === 'replace') row[1] = element(20);
                        if (mode === 'delete') delete row[1];
                        if (mode === 'append') row.push(element(4));
                        return Complex.one();
                    },
                },
                element(2),
                element(3),
            ];
            const M = new MultiArray([1, mode === 'append' ? 4 : 3], [row]);
            expect(copied).toEqual(mode === 'replace' ? [1, 20, 3] : mode === 'delete' ? [1, 3] : [1, 2, 3]);
            expect(Object.keys(M.array)).toEqual(mode === 'delete' ? ['0', '2'] : ['0', '1', '2']);
            expect(M.array).toHaveLength(mode === 'append' ? 4 : 3);
        });

        it('copies an in-range inherited position and observes later-row growth without revisiting earlier payloads', () => {
            const inherited = Complex.two();
            const prototype: object = Object.create(Array.prototype);
            Object.defineProperty(prototype, '1', { value: inherited, configurable: true });
            const later: ElementType[] = [Complex.create(3)];
            const row: ElementType[] = [
                {
                    type: 1,
                    copy: () => {
                        later.push(Complex.create(4));
                        return Complex.one();
                    },
                },
            ];
            row.length = 2;
            Object.setPrototypeOf(row, prototype);
            const M = new MultiArray([1, 2, 2], [row, later]);
            expect(M.array.map(real)).toEqual([1, 2, 3, 4]);
            expect(M.array[1]).not.toBe(inherited);
            expect(M.array[2]).not.toBe(later[0]);
            expect(M.array[3]).not.toBe(later[1]);
        });
    });

    describe('Public imports without creating a variable page pitch', () => {
        describe.each(['constructor', 'assignRows'] as const)('%s', (mode) => {
            it.each([
                [1, 1],
                [1, 1, 1, 1],
                [1, 1, 0],
            ])('rejects initial excess width independently of rank: %j', (...shape) => {
                const rows = [[Complex.one(), Complex.create(9)]];
                const target = new MultiArray([1, 1]);
                target.dimension = shape.slice();
                const dimensions = target.dimension;
                const original = target.array;
                expectWidthRejection(() => (mode === 'constructor' ? new MultiArray(shape, rows) : MultiArrayStorage.assignRows(target, rows)), 0, 2, 1);
                expect(shape).toEqual(dimensions);
                expect(target.dimension).toBe(dimensions);
                expect(target.array === original).toBe(mode === 'constructor');
                expect(Object.keys(target.array)).toEqual(mode === 'assignRows' ? [] : ['0']);
            });

            it('does not reinterpret an initial width object as a later physical pitch', () => {
                const coercions: string[] = [];
                let reads = 0;
                const length = {
                    [Symbol.toPrimitive](hint: string) {
                        const n = coercions.length === 0 ? 1 : 2;
                        coercions.push(hint + ':' + n);
                        return n;
                    },
                };
                const row = new Proxy([Complex.one()], {
                    get(target, key, receiver) {
                        if (key === 'length') return ++reads === 1 ? length : 1;
                        return Reflect.get(target, key, receiver);
                    },
                });
                const rows = [row, [Complex.two()], [Complex.create(3)], [Complex.create(4)]];
                const M = mode === 'constructor' ? new MultiArray([2, 1, 2], rows) : new MultiArray([2, 1, 2]);
                if (mode === 'assignRows') MultiArrayStorage.assignRows(M, rows);
                expect(reads).toBe(mode === 'constructor' ? 3 : 4);
                expect(coercions).toEqual(['number:1']);
                expect(M.array.map(real)).toEqual([1, 2, 3, 4]);
                expect(Object.keys(M.array)).toEqual(['0', '1', '2', '3']);
                expect(MultiArray.linearLength(M)).toBe(4);
                expect(MultiArray.linearize(M).map(real)).toEqual([1, 2, 3, 4]);
                expect(MultiArrayStorage.row(M, 2).offset).toBe(2);
                expect(MultiArrayStorage.matrix(M, 1).offset).toBe(2);
                expect(wire(M)).toEqual([1, 2, 3, 4]);
                expect(coercions).toEqual(['number:1']);
            });

            it('retains the observable extra read of the outer row count', () => {
                const events: string[] = [];
                const rows = new Proxy(
                    [1, 2].map(
                        (n) =>
                            new Proxy([Complex.create(n)], {
                                get(target, key, receiver) {
                                    if (key === '0') events.push('get:' + n);
                                    return Reflect.get(target, key, receiver);
                                },
                            }),
                    ),
                    {
                        get(target, key, receiver) {
                            if (key === 'length') events.push('count');
                            return Reflect.get(target, key, receiver);
                        },
                    },
                );
                const M = mode === 'constructor' ? new MultiArray([1, 1, 2], rows) : new MultiArray([1, 1, 2]);
                if (mode === 'assignRows') MultiArrayStorage.assignRows(M, rows);
                expect(events).toEqual(
                    mode === 'constructor'
                        ? ['count', 'count', 'count', 'get:1', 'count', 'get:2', 'count']
                        : ['count', 'count', 'count', 'get:1', 'count', 'count', 'get:2', 'count', 'count'],
                );
                expect(M.array.map(real)).toEqual([1, 2]);
            });

            it.each([
                [2, 1],
                [1, 1, 2],
            ])('rejects a final width observation after retaining both earlier writes: %j', (...shape) => {
                let reads = 0;
                const finalRead = mode === 'constructor' ? 3 : 4;
                const first = Complex.one();
                const second = Complex.two();
                const row = new Proxy([first], {
                    get(target, key, receiver) {
                        if (key === 'length') return ++reads === finalRead ? 2 : 1;
                        return Reflect.get(target, key, receiver);
                    },
                });
                const rows = [row, [second]];
                const target = new MultiArray(shape);
                const references = jest.spyOn(MultiArrayStorage, 'row');
                try {
                    expectWidthRejection(() => (mode === 'constructor' ? new MultiArray(shape, rows) : MultiArrayStorage.assignRows(target, rows)), 0, 2, 1);
                    const data = references.mock.results[0].value.data as ElementType[];
                    expect(data.map(real)).toEqual([1, 2]);
                    expect(Object.keys(data)).toEqual(['0', '1']);
                    expect(reads).toBe(finalRead);
                    expect(target.array === data).toBe(mode === 'assignRows');
                    expect(data[0] === first).toBe(mode === 'assignRows');
                    expect(data[1] === second).toBe(mode === 'assignRows');
                } finally {
                    references.mockRestore();
                }
            });

            it('rejects excess width after an earlier effect adds trailing singleton dimensions', () => {
                const dimensions = [2, 1];
                const shape = [2, 1];
                shape.slice = () => dimensions;
                const target = new MultiArray([2, 1]);
                target.dimension = dimensions;
                const first = Complex.one();
                const row: ElementType[] = [
                    {
                        type: 1,
                        copy: () => {
                            dimensions.push(1, 1);
                            return first;
                        },
                    },
                ];
                if (mode === 'assignRows') {
                    Object.defineProperty(row, '0', {
                        get: () => {
                            dimensions.push(1, 1);
                            return first;
                        },
                    });
                }
                const rows = [row, [Complex.two(), Complex.create(9)], [Complex.create(3)], [Complex.create(4)]];
                const references = jest.spyOn(MultiArrayStorage, 'row');
                try {
                    expectWidthRejection(() => (mode === 'constructor' ? new MultiArray(shape, rows) : MultiArrayStorage.assignRows(target, rows)), 1, 2, 1);
                    const data = references.mock.results[0].value.data as ElementType[];
                    expect(dimensions).toEqual([2, 1, 1, 1]);
                    expect(Object.keys(data)).toEqual(['0']);
                    expect(data[0]).toBe(first);
                } finally {
                    references.mockRestore();
                }
            });

            it('treats the width of a nested cell payload independently from its containing row', () => {
                const nested = MultiArray.firstRow([Complex.one(), Complex.two(), Complex.create(3)]);
                const rows = [[nested], [Complex.create(4)]];
                const M = mode === 'constructor' ? new MultiArray([1, 1, 2], rows, true) : new MultiArray([1, 1, 2], undefined, true);
                if (mode === 'assignRows') MultiArrayStorage.assignRows(M, rows);
                expect(M.isCell).toBe(true);
                expect((M.array[0] as MultiArray).array.map(real)).toEqual([1, 2, 3]);
                expect(M.array[0] === nested).toBe(mode === 'assignRows');
            });
        });

        it.each(['hole', 'present', 'undefined', 'inherited'] as const)('rejects a transient 2-D %s at its visited excess position', (kind) => {
            const events: string[] = [];
            const raw: ElementType[] = [Complex.one()];
            raw.length = 2;
            if (kind === 'present') raw[1] = Complex.create(9);
            if (kind === 'undefined') raw[1] = undefined;
            if (kind === 'inherited') {
                const prototype: object = Object.create(Array.prototype);
                Object.defineProperty(prototype, '1', { value: Complex.create(9) });
                Object.setPrototypeOf(raw, prototype);
            }
            let reads = 0;
            const row = new Proxy(raw, {
                get(target, key, receiver) {
                    if (key === 'length') return ++reads === 2 ? 2 : 1;
                    if (key === '0' || key === '1') events.push('get:' + key);
                    return Reflect.get(target, key, receiver);
                },
                has(target, key) {
                    events.push('has:' + String(key));
                    return Reflect.has(target, key);
                },
            });
            expectWidthRejection(() => new MultiArray([1, 1], [row]), 0, 2, 1);
            expect(events).toEqual(['has:0', 'get:0', 'has:1', ...(kind === 'hole' ? [] : ['get:1'])]);
            expect(reads).toBe(2);
        });

        it.each(['hole', 'present', 'undefined', 'inherited'] as const)('rejects an assignRows %s when each loop length object hides its visited excess', (kind) => {
            const events: string[] = [];
            const first = Complex.one();
            const raw: ElementType[] = [first];
            raw.length = 2;
            if (kind === 'present') raw[1] = Complex.create(9);
            if (kind === 'undefined') raw[1] = undefined;
            if (kind === 'inherited') {
                const prototype: object = Object.create(Array.prototype);
                Object.defineProperty(prototype, '1', { value: Complex.create(9) });
                Object.setPrototypeOf(raw, prototype);
            }
            let reads = 0;
            const row = new Proxy(raw, {
                get(target, key, receiver) {
                    if (key === 'length') {
                        events.push('length:' + ++reads);
                        if (reads === 2 || reads === 3) {
                            let conversions = 0;
                            return {
                                [Symbol.toPrimitive]() {
                                    const n = ++conversions === 1 ? 1 : 2;
                                    events.push('convert:' + n);
                                    return n;
                                },
                            };
                        }
                        return 1;
                    }
                    if (key === '0' || key === '1') events.push('get:' + key);
                    return Reflect.get(target, key, receiver);
                },
                has(target, key) {
                    events.push('has:' + String(key));
                    return Reflect.has(target, key);
                },
            });
            const M = new MultiArray([1, 1, 2]);
            const previousArray = M.array;
            expectWidthRejection(() => MultiArrayStorage.assignRows(M, [row]), 0, 2, 1);
            expect(events).toEqual([
                'length:1',
                'length:2',
                'convert:1',
                'convert:2',
                'has:0',
                'get:0',
                'length:3',
                'convert:1',
                'convert:2',
                'has:1',
                ...(kind === 'hole' ? [] : ['get:1']),
            ]);
            expect(M.array).not.toBe(previousArray);
            expect(M.array).toHaveLength(1);
            expect(Object.keys(M.array)).toEqual(['0']);
            expect(M.array[0]).toBe(first);
            expect(wire(M)).toEqual([1]);
        });

        it.each(['has', 'get'] as const)('preserves an assignRows sentinel from excess %s before its position guard', (stage) => {
            const failure = new RangeError('excess ' + stage);
            let reads = 0;
            const row = new Proxy([Complex.one(), Complex.create(9)], {
                get(target, key, receiver) {
                    if (key === 'length') {
                        if (++reads === 1) return 1;
                        let conversions = 0;
                        return { [Symbol.toPrimitive]: () => (++conversions === 1 ? 1 : 2) };
                    }
                    if (key === '1' && stage === 'get') throw failure;
                    return Reflect.get(target, key, receiver);
                },
                has(target, key) {
                    if (key === '1' && stage === 'has') throw failure;
                    return Reflect.has(target, key);
                },
            });
            const M = new MultiArray([1, 1, 2]);
            let caught: unknown;
            try {
                MultiArrayStorage.assignRows(M, [row]);
            } catch (error) {
                caught = error;
            }
            expect(caught).toBe(failure);
            expect(Object.keys(M.array)).toEqual(['0']);
            expect(real(M.array[0])).toBe(1);
            expect(reads).toBe(3);
        });

        it.each(['has', 'get'] as const)('observes geometry narrowed by assignRows %s before validating that position', (stage) => {
            const M = new MultiArray([1, 2, 2]);
            const events: string[] = [];
            const row = new Proxy([Complex.one(), Complex.two()], {
                get(target, key, receiver) {
                    if (key === '1') {
                        events.push('get:1');
                        if (stage === 'get') M.dimension[1] = 1;
                    }
                    return Reflect.get(target, key, receiver);
                },
                has(target, key) {
                    if (key === '1') {
                        events.push('has:1');
                        if (stage === 'has') M.dimension[1] = 1;
                    }
                    return Reflect.has(target, key);
                },
            });
            expectWidthRejection(() => MultiArrayStorage.assignRows(M, [row]), 0, 2, 1);
            expect(events).toEqual(['has:1', 'get:1']);
            expect(Object.keys(M.array)).toEqual(['0']);
            expect(real(M.array[0])).toBe(1);
        });

        it('allows live width growth while assignRows retains its captured row descriptor and shares payloads', () => {
            const M = new MultiArray([1, 1, 2]);
            const copy = jest.fn(() => Complex.create(99));
            const first: ElementType = { type: 1, copy };
            const second: ElementType = { type: 1, copy };
            let reads = 0;
            const row = new Proxy<ElementType[]>([first, second], {
                get(target, key, receiver) {
                    if (key === 'length') {
                        if (++reads === 1 || reads >= 4) return 1;
                        let conversions = 0;
                        return { [Symbol.toPrimitive]: () => (++conversions === 1 ? 1 : 2) };
                    }
                    if (key === '0') {
                        M.dimension[0] = 2;
                        M.dimension[1] = 2;
                    }
                    return Reflect.get(target, key, receiver);
                },
            });
            MultiArrayStorage.assignRows(M, [row]);
            expect(M.dimension).toEqual([2, 2, 2]);
            expect(M.array).toHaveLength(2);
            expect(Object.keys(M.array)).toEqual(['0', '1']);
            expect(M.array[0]).toBe(first);
            expect(M.array[1]).toBe(second);
            expect(copy).not.toHaveBeenCalled();
        });

        it('retains the assignRows destination captured before an indexed source getter runs', () => {
            const payload = Complex.one();
            const alternate = Complex.create(99);
            const alternateData: ElementType[] = [alternate];
            let sourceRead = false;
            let originalData: ElementType[] | undefined;
            const row: ElementType[] = [];
            Object.defineProperty(row, '0', {
                get: () => {
                    sourceRead = true;
                    return payload;
                },
            });
            const M = new MultiArray([1, 1]);
            const originalRow = MultiArrayStorage.row;
            const reference = jest.spyOn(MultiArrayStorage, 'row').mockImplementation((value, index) => {
                const original = originalRow(value, index);
                originalData = original.data as ElementType[];
                return {
                    get data() {
                        return sourceRead ? alternateData : original.data;
                    },
                    offset: original.offset,
                    length: original.length,
                    increment: original.increment,
                };
            });
            try {
                MultiArrayStorage.assignRows(M, [row]);
                expect(sourceRead).toBe(true);
                expect(M.array).toBe(originalData);
                expect(M.array[0]).toBe(payload);
                expect(alternateData).toHaveLength(1);
                expect(alternateData[0]).toBe(alternate);
            } finally {
                reference.mockRestore();
            }
        });

        it('keeps BigInt length support specific to assignRows instead of applying ToLength universally', () => {
            const makeRow = () =>
                new Proxy([Complex.one()], {
                    get(target, key, receiver) {
                        if (key === 'length') return BigInt(1);
                        return Reflect.get(target, key, receiver);
                    },
                });
            expect(() => new MultiArray([1, 1, 2], [makeRow(), [Complex.two()]])).toThrow(TypeError);
            const M = new MultiArray([1, 1, 2]);
            MultiArrayStorage.assignRows(M, [makeRow(), [Complex.two()]]);
            expect(M.array.map(real)).toEqual([1, 2]);
            expect(typeof MultiArrayStorage.rowLengths(M)?.[0]).toBe('bigint');
            expect(wire(M)).toEqual([1, 2]);
        });

        it('preserves fractional relational bounds in the separate assignRows loop', () => {
            let reads = 0;
            const row = new Proxy([Complex.one(), Complex.two()], {
                get(target, key, receiver) {
                    if (key === 'length') return ++reads === 1 || reads === 5 ? 1 : 1.5;
                    return Reflect.get(target, key, receiver);
                },
            });
            const M = new MultiArray([1, 2]);
            MultiArrayStorage.assignRows(M, [row]);
            expect(M.array.map(real)).toEqual([1, 2]);
            expect(reads).toBe(5);
        });
    });

    // Observe the current host-input acceptance after page-pitch allocation was
    // removed. These cases do not establish a new validation policy or MATLAB semantics.
    describe('Current nonnumeric length observations in N-D imports', () => {
        describe.each(['constructor', 'assignRows'] as const)('%s', (mode) => {
            it.each([
                { name: 'NaN', length: NaN },
                { name: 'undefined', length: undefined },
                { name: 'a nonnumeric string', length: 'not-a-number' },
            ])('accepts $name without visiting indexed source values', (specimen) => {
                const events: string[] = [];
                const unexpectedVisit = new Error('nonnumeric length must not visit source positions');
                let reads = 0;
                const row = new Proxy([Complex.one()], {
                    get(target, key, receiver) {
                        if (key === 'length') {
                            events.push('length:' + ++reads);
                            return specimen.length;
                        }
                        if (typeof key === 'string' && /^(0|[1-9]\d*)$/.test(key)) {
                            events.push('get:' + key);
                            throw unexpectedVisit;
                        }
                        return Reflect.get(target, key, receiver);
                    },
                    has(_target, key) {
                        events.push('has:' + String(key));
                        // Fail immediately if loop termination regresses, rather than hanging.
                        throw unexpectedVisit;
                    },
                });
                const shape = [1, 1, 2];
                const target = mode === 'assignRows' ? new MultiArray(shape) : undefined;
                const dimensions = target?.dimension ?? shape;
                const previousArray = target?.array;
                const M = target ?? new MultiArray(shape, [row]);
                if (target) MultiArrayStorage.assignRows(target, [row]);
                expect(M.dimension === dimensions).toBe(mode === 'assignRows');
                expect(M.array).not.toBe(previousArray);
                expect(shape).toEqual([1, 1, 2]);
                expect(M.dimension).toEqual([1, 1, 2]);
                expect(Array.isArray(M.array)).toBe(true);
                expect(M.array).toHaveLength(1);
                expect(Object.keys(M.array)).toEqual([]);
                expect(0 in M.array).toBe(false);
                expect(MultiArray.linearLength(M)).toBe(1);
                expect(MultiArray.linearize(M)).toEqual([undefined]);
                const lengths = MultiArrayStorage.rowLengths(M);
                expect(lengths).toHaveLength(1);
                expect(0 in lengths!).toBe(true);
                expect(lengths![0]).toBe(specimen.length);
                expect(MultiArrayStorage.row(M, 0).length).toBe(specimen.length === undefined ? 1 : specimen.length);
                expect(events).toEqual(['length:1', 'length:2', 'length:3']);
                expect(RuntimeValueCodec.encode(M)).toEqual({
                    type: 'array',
                    dimensions: [1, 1, 2],
                    cell: false,
                    packed: {
                        real: new Float64Array(0),
                        imaginary: new Float64Array(0),
                        numericType: new Uint8Array(0),
                    },
                });
                expect(events).toEqual(['length:1', 'length:2', 'length:3']);
                expect(reads).toBe(3);
            });
        });
    });

    describe('Other supported row-import observations', () => {
        it('retains constructor normalization and independent public row extents', () => {
            const shape = [2, 1, 1, 1];
            const normalized = new MultiArray(shape);
            const M = MultiArray.firstRow([Complex.one(), Complex.create(9)]);
            MultiArray.appendRow(M, [Complex.two()]);
            M.dimension = normalized.dimension;
            M.array.length = 3;
            expect(shape).toEqual([2, 1, 1, 1]);
            expect(M.dimension).toEqual([2, 1]);
            expect(M.array).toHaveLength(3);
            expect(Object.keys(M.array)).toEqual(['0', '1', '2']);
            expect(M.array.map(real)).toEqual([1, 2, 9]);
            expect(MultiArray.linearLength(M)).toBe(3);
            expect(MultiArray.linearize(M).map(real)).toEqual([1, 2, 9]);
            expect(MultiArrayStorage.matrix(M, 1).offset).toBe(2);
            expect(wire(M)).toEqual([1, 9, 2]);
        });

        it.each(['constructor', 'assignRows'] as const)('records the zero-first-dimension %s observation without widening storage', (mode) => {
            const rows = [[Complex.one(), Complex.two()]];
            const M = mode === 'constructor' ? new MultiArray([0, 1, 2], rows) : new MultiArray([0, 1, 2]);
            if (mode === 'assignRows') MultiArrayStorage.assignRows(M, rows);
            expect(M.dimension).toEqual([0, 1, 2]);
            expect(M.array).toHaveLength(1);
            expect(Object.keys(M.array)).toEqual(['NaN']);
            expect(real(Reflect.get(M.array, 'NaN') as ElementType)).toBe(2);
            expect(MultiArray.linearLength(M)).toBe(1);
            expect(MultiArray.linearize(M)).toEqual([undefined]);
            expect(MultiArrayStorage.matrix(M, 1).offset).toBe(0);
            expect(wire(M)).toEqual([2, 2]);
        });
    });

    describe('Internal row imports outside the approved rejection', () => {
        const imports: {
            name: string;
            shape: number[];
            normalized?: number[];
            rows: number[][];
            data: (number | undefined)[];
            keys: string[];
            encoded: number[];
        }[] = [
            {
                name: 'rectangular 2-D',
                shape: [2, 2],
                rows: [
                    [1, 2],
                    [3, 4],
                ],
                data: [1, 3, 2, 4],
                keys: ['0', '1', '2', '3'],
                encoded: [1, 2, 3, 4],
            },
            { name: 'shorter 2-D rows', shape: [2, 2], rows: [[1], []], data: [1, undefined, undefined, undefined], keys: ['0'], encoded: [1] },
            {
                name: 'rectangular N-D',
                shape: [2, 2, 2],
                rows: [
                    [1, 3],
                    [2, 4],
                    [5, 7],
                    [6, 8],
                ],
                data: [1, 2, 3, 4, 5, 6, 7, 8],
                keys: ['0', '1', '2', '3', '4', '5', '6', '7'],
                encoded: [1, 3, 2, 4, 5, 7, 6, 8],
            },
            {
                name: 'shorter N-D rows',
                shape: [2, 2, 2],
                rows: [[1], [2, 3], [], [4, 5]],
                data: [1, 2, undefined, 3, undefined, 4, undefined, 5],
                keys: ['0', '1', '3', '5', '7'],
                encoded: [1, 2, 3, 4, 5],
            },
            { name: 'empty second dimension', shape: [2, 0, 2], rows: [[], [], [], []], data: [], keys: [], encoded: [] },
            { name: 'empty higher dimension', shape: [2, 1, 0], rows: [], data: [], keys: [], encoded: [] },
        ];
        it.each(imports)('continues to accept $name and borrow its payloads', (specimen) => {
            const M = new MultiArray(specimen.shape);
            const dimensions = M.dimension,
                previousArray = M.array,
                type = M.type;
            const rows = specimen.rows.map((row) => row.map((n) => Complex.create(n)));
            MultiArrayStorage.assignRows(M, rows);
            expect(M.dimension).toBe(dimensions);
            expect(M.dimension).toEqual(specimen.normalized ?? specimen.shape);
            expect(M.array).not.toBe(previousArray);
            expect(M.type).toBe(type);
            expect(M.isCell).toBe(false);
            expect(Object.keys(M.array)).toEqual(specimen.keys);
            expect(Array.from(M.array, (value) => (value === undefined ? undefined : real(value)))).toEqual(specimen.data);
            expect(wire(M)).toEqual(specimen.encoded);
            const [m, n] = M.dimension;
            for (let row = 0; row < rows.length; row++)
                for (let column = 0; column < rows[row].length; column++) {
                    const offset = Math.floor(row / m) * m * n + column * m + (row % m);
                    expect(M.array[offset]).toBe(rows[row][column]);
                }
        });

        it('preserves holes and explicit undefined in in-range N-D internal rows', () => {
            const missing: ElementType[] = [Complex.one(), Complex.two()];
            delete missing[1];
            const last = [Complex.create(3), Complex.create(4)];
            const sparse = new MultiArray([1, 2, 2]);
            MultiArrayStorage.assignRows(sparse, [missing, last]);
            expect(Object.keys(sparse.array)).toEqual(['0', '2', '3']);
            expect(sparse.array[0]).toBe(missing[0]);
            expect(sparse.array[2]).toBe(last[0]);
            expect(wire(sparse)).toEqual([1, 3, 4]);
            const explicit = new MultiArray([1, 2, 2]);
            MultiArrayStorage.assignRows(explicit, [[missing[0], undefined], last]);
            expect(1 in explicit.array).toBe(true);
            expect(explicit.array[1]).toBeUndefined();
            expect(explicit.array[2]).toBe(last[0]);
            expect(() => RuntimeValueCodec.encode(explicit)).toThrow('Unsupported runtime value: [object Undefined]');
        });

        it('preserves heterogeneous cells, sharing and the exact internal-import wire fixture', () => {
            const text = CharString.create('first', "'");
            const number = Complex.one();
            const nested = MultiArray.firstRow([Complex.create(7)]);
            const tail = CharString.create('last', '"');
            const rows: ElementType[][] = [[text], [number], [nested], [tail]];
            const M = new MultiArray([2, 1, 2], undefined, true);
            const dimensions = M.dimension,
                type = M.type;
            MultiArrayStorage.assignRows(M, rows);
            expect(M.dimension).toBe(dimensions);
            expect(M.isCell).toBe(true);
            expect(M.type).toBe(type);
            [text, number, nested, tail].forEach((value, index) => expect(M.array[index]).toBe(value));
            expect(RuntimeValueCodec.encode(M)).toEqual({
                type: 'array',
                dimensions: [2, 1, 2],
                cell: true,
                values: [
                    { type: 'char', value: 'first', quote: "'" },
                    { type: 'complex', real: '1', imaginary: '0', numericType: Complex.REAL },
                    {
                        type: 'array',
                        dimensions: [1, 1],
                        cell: false,
                        packed: {
                            real: Float64Array.of(7),
                            imaginary: Float64Array.of(0),
                            numericType: Uint8Array.of(Complex.REAL),
                        },
                    },
                    { type: 'char', value: 'last', quote: '"' },
                ],
            });
            rows[1][0] = Complex.create(99);
            expect(M.array[1]).toBe(number);
            Complex.realSet(number, 5);
            expect(real(M.array[1])).toBe(5);
            text.str = 'changed';
            expect((M.array[0] as CharString).str).toBe('changed');
        });

        it('does not invoke the payload copy protocol during an in-range internal import', () => {
            const failure = new Error('assignRows must not copy');
            const copy = jest.fn(() => {
                throw failure;
            });
            const first = { type: 1, copy },
                second = { type: 1, copy };
            const rows: ElementType[][] = [[first], [second]];
            const M = new MultiArray([1, 1, 2]);
            MultiArrayStorage.assignRows(M, rows);
            expect(copy).not.toHaveBeenCalled();
            expect(M.array[0]).toBe(first);
            expect(M.array[1]).toBe(second);
            rows[0][0] = Complex.create(99);
            expect(M.array[0]).toBe(first);
        });

        it('rejects excess width without normalizing explicit trailing singleton dimensions on a 2-D target', () => {
            const M = new MultiArray([2, 1]);
            const dimensions = M.dimension;
            dimensions.push(1, 1);
            const rows = [[Complex.one(), Complex.create(9)], [Complex.two()]];
            expectWidthRejection(() => MultiArrayStorage.assignRows(M, rows), 0, 2, 1);
            expect(M.dimension).toBe(dimensions);
            expect(M.dimension).toEqual([2, 1, 1, 1]);
            expect(Object.keys(M.array)).toEqual([]);
        });

        it('preserves the original loop termination for a nonnumeric 2-D proxy length', () => {
            const row = new Proxy([Complex.one()], {
                get(target, key, receiver) {
                    if (key === 'length') return NaN;
                    return Reflect.get(target, key, receiver);
                },
            });
            const M = new MultiArray([1, 1]);
            MultiArrayStorage.assignRows(M, [row]);
            expect(M.dimension).toEqual([1, 1]);
            expect(M.array).toHaveLength(1);
            expect(Object.keys(M.array)).toEqual([]);
            expect(wire(M)).toEqual([]);
        });

        it('keeps the existing zero-first-dimension internal-import behavior', () => {
            const rows = [[Complex.one(), Complex.two()]];
            const M = new MultiArray([0, 1, 2]);
            const dimensions = M.dimension;
            MultiArrayStorage.assignRows(M, rows);
            expect(M.dimension).toBe(dimensions);
            expect(M.dimension).toEqual([0, 1, 2]);
            expect(M.array).toHaveLength(1);
            expect(Object.keys(M.array)).toEqual(['NaN']);
            expect(Reflect.get(M.array, 'NaN')).toBe(rows[0][1]);
        });
    });

    describe('Behaviors outside the limited rejection must remain unchanged', () => {
        it.each([
            [2, 1],
            [2, 1, 1, 1],
        ])('rejects overwide rows when the normalized rank is two: %j', (...shape) => {
            const rows = [[Complex.one(), Complex.create(9)], [Complex.two()]];
            expectWidthRejection(() => new MultiArray(shape, rows), 0, 2, 1);
        });

        it('does not introduce row-width rejection for a zero first dimension', () => {
            const M = new MultiArray([0, 1, 2], [[Complex.one(), Complex.two()]]);
            expect(M.dimension).toEqual([0, 1, 2]);
            expect(M.array).toHaveLength(1);
        });

        it('keeps shorter N-D rows sparse instead of zero-filling them', () => {
            const M = new MultiArray(
                [2, 2, 2],
                [[1], [2, 3], [], [4, 5]].map((row) => row.map((n) => Complex.create(n))),
            );
            expect(M.dimension).toEqual([2, 2, 2]);
            expect(Object.keys(M.array)).toEqual(['0', '1', '3', '5', '7']);
            expect(Array.from(M.array, (value) => (value === undefined ? undefined : real(value)))).toEqual([1, 2, undefined, 3, undefined, 4, undefined, 5]);
            expect(MultiArrayStorage.matrix(M, 1).offset).toBe(4);
            expect(wire(M)).toEqual([1, 2, 3, 4, 5]);
        });

        it('keeps valid sparse slots distinct from explicit undefined', () => {
            const missing: ElementType[] = [Complex.one(), Complex.two()];
            delete missing[1];
            const sparse = new MultiArray([1, 2, 2], [missing, [Complex.create(3), Complex.create(4)]]);
            const explicit = new MultiArray(
                [1, 2, 2],
                [
                    [Complex.one(), undefined],
                    [Complex.create(3), Complex.create(4)],
                ],
            );
            expect(1 in sparse.array).toBe(false);
            expect(1 in explicit.array).toBe(true);
            expect(wire(sparse)).toEqual([1, 3, 4]);
            expect(() => RuntimeValueCodec.encode(explicit)).toThrow('Unsupported runtime value: [object Undefined]');
        });

        it('retains the current instrumented length-read and copy sequence for in-range rows', () => {
            const events: string[] = [];
            const rows = [1, 2, 3, 4].map(
                (n, r) =>
                    new Proxy(
                        [
                            {
                                type: 1,
                                copy: () => {
                                    events.push('copy:' + n);
                                    return Complex.create(n);
                                },
                            },
                        ],
                        {
                            get(target, key, receiver) {
                                if (key === 'length') events.push('length:' + r);
                                return Reflect.get(target, key, receiver);
                            },
                        },
                    ),
            );
            const M = new MultiArray([2, 1, 2], rows);
            expect(events).toEqual([
                'length:0',
                'length:0',
                'copy:1',
                'length:1',
                'length:1',
                'copy:2',
                'length:2',
                'length:2',
                'copy:3',
                'length:3',
                'length:3',
                'copy:4',
                'length:0',
                'length:1',
                'length:2',
                'length:3',
            ]);
            expect(wire(M)).toEqual([1, 2, 3, 4]);
        });

        it.each([Error, RangeError])('propagates a payload %p unchanged instead of classifying it as a width error', (ErrorType) => {
            const failure = new ErrorType('payload-copy');
            const events: number[] = [];
            const value = (n: number): ElementType => ({
                type: 1,
                copy: () => {
                    events.push(n);
                    if (n === 2) throw failure;
                    return Complex.create(n);
                },
            });
            let caught: unknown;
            try {
                new MultiArray([1, 1, 2], [[value(1)], [value(2)]]);
            } catch (error) {
                caught = error;
            }
            expect(caught).toBe(failure);
            expect(events).toEqual([1, 2]);
        });

        it('keeps direct array adoption and dimension mutation unsynchronized', () => {
            const M = new MultiArray(
                [2, 1, 2],
                [[1], [2], [3], [4]].map((row) => row.map((n) => Complex.create(n))),
            );
            const dimensions = M.dimension;
            const replacement = [10, 20, 30, 40, 50].map((n) => Complex.create(n));
            M.array = replacement;
            expect(M.array).toBe(replacement);
            expect(M.dimension).toBe(dimensions);
            expect(MultiArray.linearLength(M)).toBe(5);
            dimensions[1] = 2;
            expect(M.array).toBe(replacement);
            expect(M.array.map(real)).toEqual([10, 20, 30, 40, 50]);
        });

        it('preserves the legacy allocation for fromFlatArray with an empty higher dimension', () => {
            const M = new MultiArray([2, 3, 0]);
            MultiArray.fromFlatArray(M, []);
            expect(M.dimension).toEqual([2, 3, 0]);
            expect(M.array).toHaveLength(6);
            expect(MultiArray.linearLength(M)).toBe(6);
            expect(M.array.every((value) => value === undefined)).toBe(true);
        });

        it.each([false, true])('keeps decoder acceptance and existing excess-value loss independent of row construction (cell=%s)', (cell) => {
            const values = [1, 2, 3, 4, 5];
            const encoded: EncodedRuntimeValue = {
                type: 'array',
                dimensions: [2, 1, 2],
                cell,
                ...(cell
                    ? { values: values.map((n) => ({ type: 'complex' as const, real: String(n), imaginary: '0', numericType: Complex.REAL })) }
                    : { packed: { real: Float64Array.from(values), imaginary: new Float64Array(5), numericType: new Uint8Array(5).fill(Complex.REAL) } }),
            };
            const M = RuntimeValueCodec.decode(encoded) as MultiArray;
            expect(M.dimension).toEqual([2, 1, 2]);
            expect(M.isCell).toBe(cell);
            expect(M.array.map(real)).toEqual([1, 2, 3, 4]);
            expect(wire(M)).toEqual([1, 2, 3, 4]);
        });
    });
});
