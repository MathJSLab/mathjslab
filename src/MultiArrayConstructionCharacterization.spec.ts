import { Complex, type ComplexType } from './Complex';
import { MultiArray, type ElementType } from './MultiArray';
import { MultiArrayStorage } from './MultiArrayStorage';
import { RuntimeValueCodec, type EncodedRuntimeValue } from './RuntimeValueCodec';
import { Interpreter } from './Interpreter';

// Historical fixtures were confirmed against the pre-migration source snapshot.
// No test depends on that temporary directory. `failing` tests EXECUTE known
// regressions against historical expectations: an unexpected pass requires review.
// They do not authorize a new contract for irregular materialized values.
const real = (value: ElementType): number => Complex.realToNumber(value as ComplexType);
const wire = (M: MultiArray): number[] => {
    const encoded = RuntimeValueCodec.encode(M);
    if (encoded.type !== 'array' || !encoded.packed) throw new Error('Expected numeric wire fixture');
    return Array.from(encoded.packed.real);
};
const copyFixture = (mode: string) => {
    const events: string[] = [],
        failure = new Error('copy-probe');
    let rows: ElementType[][];
    const element = (value: number): ElementType => ({
        type: 1,
        copy: () => {
            events.push('copy:' + value);
            if (mode === 'earlier' ? value === 3 : value === 1) {
                if (mode === 'self') rows[0].push(Complex.create(9));
                if (mode === 'later') rows[1].push(Complex.create(9));
                if (mode === 'earlier') rows[0][0] = Complex.create(9);
                if (mode === 'delete') delete rows[0][1];
                if (mode === 'replace') rows[0][1] = element(9);
                if (mode === 'throw') throw failure;
            }
            return Complex.create(value);
        },
    });
    rows = [
        [element(1), element(2)],
        [element(3), element(4)],
        [element(5), element(6)],
        [element(7), element(8)],
    ];
    if (mode === 'hole') delete rows[0][1];
    if (mode === 'undefined') rows[0][1] = undefined;
    if (mode === 'getter')
        Object.defineProperty(rows[0], 1, {
            configurable: true,
            get: () => {
                events.push('get:0:1');
                return Complex.create(9);
            },
        });
    return { rows, events, failure };
};

describe.each(['number', 'decimal'] as const)('Historical construction observations (%s)', (backend) => {
    let previous: typeof Complex.engine;
    beforeEach(() => {
        previous = Complex.engine;
        Complex.engine = backend;
    });
    afterEach(() => {
        Complex.engine = previous;
    });

    // The former pitch-bearing inputs remain recorded in numeric-array-model.md.
    // MC-D01/03 divergences are still exercised below without those retired states.
    it.each([
        { name: 'A', rows: [[1, 2], [3], [4], [5]], row: 0 },
        { name: 'B', rows: [[1], [3, 2], [4], [5]], row: 1 },
    ])('rejects the retired overwide row structure $name at its public boundary', (specimen) => {
        const rows = specimen.rows.map((row) => row.map((value) => Complex.create(value)));
        let caught: unknown;
        try {
            new MultiArray([2, 1, 2], rows);
        } catch (error) {
            caught = error;
        }
        expect(caught).toBeInstanceOf(RangeError);
        expect((caught as Error).message).toBe('MultiArray: row ' + (specimen.row + 1) + ' has 2 columns; expected at most 1.');
    });

    it('characterizes the preexisting loss of irregular excess values in decoder round trips', () => {
        // An independent v1 wire fixture preserves decoder behavior without
        // asking the engine to manufacture the retired pitch-dependent source.
        const encoded: EncodedRuntimeValue = {
            type: 'array',
            dimensions: [2, 1, 2],
            cell: false,
            packed: {
                real: Float64Array.of(1, 2, 3, 4, 5),
                imaginary: new Float64Array(5),
                numericType: new Uint8Array(5).fill(Complex.REAL),
            },
        };
        const decoded = RuntimeValueCodec.decode(encoded) as MultiArray;
        expect(decoded.dimension).toEqual([2, 1, 2]);
        expect(decoded.array.map(real)).toEqual([1, 2, 3, 4]);
        expect(wire(decoded)).toEqual([1, 2, 3, 4]);
    });

    it.each(['earlier', 'delete', 'replace', 'hole', 'getter'])('preserves native row-map copy effects: %s', (mode) => {
        const reference = copyFixture(mode);
        // Independent description of the old nested native-map visitation.
        const expected = reference.rows.map((row) => row.map((value) => (value && typeof value.copy === 'function' ? (value.copy() as ElementType) : value)));
        const actual = copyFixture(mode);
        const M = new MultiArray([2, 2, 2], actual.rows);
        expect(actual.events).toEqual(reference.events);
        expect(wire(M)).toEqual(expected.flat().map(real));
    });

    it('rejects a later row extended by copy while retaining the preceding copy effects', () => {
        const fixture = copyFixture('later');
        let caught: unknown;
        try {
            new MultiArray([2, 2, 2], fixture.rows);
        } catch (error) {
            caught = error;
        }
        expect(caught).toBeInstanceOf(RangeError);
        expect((caught as Error).message).toBe('MultiArray: row 2 has 3 columns; expected at most 2.');
        expect(fixture.events).toEqual(['copy:1', 'copy:2']);
        expect(fixture.rows[1]).toHaveLength(3);
    });

    it('preserves the distinction between a missing slot and explicit undefined', () => {
        const absent = copyFixture('hole'),
            present = copyFixture('undefined');
        expect(1 in absent.rows[0]).toBe(false);
        expect(1 in present.rows[0]).toBe(true);
        expect(wire(new MultiArray([2, 2, 2], absent.rows))).toEqual([1, 3, 4, 5, 6, 7, 8]);
        expect(() => RuntimeValueCodec.encode(new MultiArray([2, 2, 2], present.rows))).toThrow('Unsupported runtime value: [object Undefined]');
    });

    it('propagates the same copy exception and stops visiting later elements', () => {
        const fixture = copyFixture('throw');
        let caught: unknown;
        try {
            new MultiArray([2, 2, 2], fixture.rows);
        } catch (error) {
            caught = error;
        }
        expect(caught).toBe(fixture.failure);
        expect(fixture.events).toEqual(['copy:1']);
    });

    it('keeps sparse slots sparse through a regular shallow storage copy', () => {
        const M = new MultiArray([2, 2]);
        delete M.array[1];
        const original = M.array;
        M.array = M.array.slice();
        expect(M.array).not.toBe(original);
        expect(Object.keys(M.array)).toEqual(Object.keys(original));
        expect(1 in M.array).toBe(false);
        expect(Array.from(M.array)).toHaveLength(4);
        expect(1 in Array.from(M.array)).toBe(true);
    });

    describe('Known regressions — historical expectations, not new irregular-value contracts', () => {
        describe('shallow storage copy with independent row extents', () => {
            let M: MultiArray;
            let original: ElementType[];
            let originalLengths: readonly number[] | undefined;
            let beforeWire: number[], observedWire: number[];
            beforeEach(() => {
                M = MultiArray.firstRow([1, 2, 3].map((value) => Complex.create(value)));
                MultiArray.appendRow(
                    M,
                    [4, 5].map((value) => Complex.create(value)),
                );
                M.dimension[1] = 2;
                M.array.length = 5;
                original = M.array;
                originalLengths = MultiArrayStorage.rowLengths(M);
                beforeWire = wire(M);
                M.array = M.array.slice();
                observedWire = wire(M);
            });
            it('records the current wire change without changing positions or payloads', () => {
                expect(M.dimension).toEqual([2, 2]);
                expect(originalLengths).toEqual([3, 2]);
                expect(MultiArrayStorage.rowLengths(M)).toBeUndefined();
                expect(M.array).not.toBe(original);
                expect(M.array).toEqual(original);
                expect(M.array.map(real)).toEqual([1, 4, 2, 5, 3]);
                M.array.forEach((value, index) => expect(value).toBe(original[index]));
                expect(beforeWire).toEqual([1, 2, 3, 4, 5]);
                expect(observedWire).toEqual([1, 2, 4, 5, 3]);
            });
            it.failing('preserves the irregular external sequence after copying the same positions', () => {
                expect(observedWire).toEqual([1, 2, 3, 4, 5]);
            });
        });
        describe('evaluation of supported short N-D rows', () => {
            let M: MultiArray;
            let evaluationError: unknown;
            let evaluationMessage: string | undefined;
            beforeEach(() => {
                const rows = [[1, 2], [3], [4, 5], [6]].map((row) => row.map((value) => Complex.create(value)));
                M = new MultiArray([2, 2, 2], rows);
                evaluationError = undefined;
                try {
                    MultiArray.evaluate(M);
                } catch (error) {
                    evaluationError = error;
                }
                evaluationMessage = evaluationError instanceof Error ? evaluationError.message : undefined;
            });
            it('records the current TypeError after evaluating supported short N-D rows', () => {
                expect(M.dimension).toEqual([2, 2, 2]);
                expect(MultiArrayStorage.rowLengths(M)).toEqual([2, 1, 2, 1]);
                expect(M.array).toHaveLength(8);
                expect(3 in M.array).toBe(false);
                expect(7 in M.array).toBe(false);
                expect(evaluationError).toBeInstanceOf(TypeError);
                expect(evaluationMessage).toBe("Cannot read properties of undefined (reading 'type')");
            });
            it.failing('rejects the irregular evaluated page at the historical concatenation boundary', () => {
                expect(evaluationMessage).toContain('evaluate: dimension mismatch');
            });
            it('retains the characterized dimension-mismatch rejection for short 2-D rows', () => {
                const rows = [[1, 2], [3]].map((row) => row.map((value) => Complex.create(value)));
                const value = new MultiArray([2, 2], rows);
                let caught: unknown;
                try {
                    MultiArray.evaluate(value);
                } catch (error) {
                    caught = error;
                }
                expect(caught).toBeInstanceOf(EvalError);
                expect((caught as Error).message).toBe('evaluate: dimension mismatch');
            });
        });
        describe('captured current-row extension with retained row-length metadata', () => {
            let M: MultiArray;
            let copyEvents: string[];
            let observedWire: number[];
            beforeEach(() => {
                const fixture = copyFixture('self');
                const captured = fixture.rows.map((row) => row.map((value) => (value && typeof value.copy === 'function' ? (value.copy() as ElementType) : value)));
                M = new MultiArray([2, 2, 2], captured);
                MultiArrayStorage.recordRowLengths(
                    M,
                    fixture.rows.map((row) => row.length),
                );
                copyEvents = fixture.events;
                // Preparation and encoding must fail outside it.failing.
                observedWire = wire(M);
            });
            it('prepares the captured canonical positions and independently retained row lengths', () => {
                expect(copyEvents).toEqual(['copy:1', 'copy:2', 'copy:3', 'copy:4', 'copy:5', 'copy:6', 'copy:7', 'copy:8']);
                expect(M.array.map(real)).toEqual([1, 3, 2, 4, 5, 7, 6, 8]);
                expect(MultiArrayStorage.rowLengths(M)).toEqual([3, 2, 2, 2]);
                expect(observedWire).toEqual([1, 2, 5, 3, 4, 5, 6, 7, 8]);
            });
            it.failing('does not include an appended current-row slot outside the captured native-map interval', () => {
                expect(observedWire).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
            });
        });
        describe('minimal current-row extension with retained row-length metadata', () => {
            let M: MultiArray;
            let copies: number;
            let observedWire: number[];
            beforeEach(() => {
                const rows: ElementType[][] = [[Complex.one()], [Complex.create(3)], [Complex.create(4)], [Complex.create(5)]];
                copies = 0;
                rows[0][0] = {
                    type: 1,
                    copy: () => {
                        copies++;
                        rows[0].push(Complex.create(6));
                        return Complex.one();
                    },
                };
                const captured = rows.map((row) => row.map((value) => (value && typeof value.copy === 'function' ? (value.copy() as ElementType) : value)));
                M = new MultiArray([2, 1, 2], captured);
                MultiArrayStorage.recordRowLengths(
                    M,
                    rows.map((row) => row.length),
                );
                observedWire = wire(M);
            });
            it('prepares the minimal canonical positions and independently retained row lengths', () => {
                expect(copies).toBe(1);
                expect(M.array.map(real)).toEqual([1, 3, 4, 5]);
                expect(MultiArrayStorage.rowLengths(M)).toEqual([2, 1, 1, 1]);
                expect(observedWire).toEqual([1, 4, 3, 4, 5]);
            });
            it.failing('preserves the minimal one-column current-row extension fixture', () => {
                expect(observedWire).toEqual([1, 3, 4, 5]);
            });
        });
        describe('instrumented row-length read sequence', () => {
            let current: string[], historical: string[];
            beforeEach(() => {
                const run = (nativeMap: boolean): string[] => {
                    const reads: string[] = [];
                    const rows = [
                        [1, 2],
                        [3, 4],
                        [5, 6],
                        [7, 8],
                    ].map(
                        (row, r) =>
                            new Proxy(
                                row.map((n) => Complex.create(n)),
                                {
                                    get(target, key, receiver) {
                                        if (key === 'length') reads.push('length:' + r);
                                        return Reflect.get(target, key, receiver);
                                    },
                                },
                            ),
                    );
                    if (nativeMap) rows.map((row) => row.map((value) => value.copy()));
                    else new MultiArray([2, 2, 2], rows);
                    return reads;
                };
                current = run(false);
                historical = run(true);
            });
            it('prepares the current and historical observation trails without expected-failure inversion', () => {
                expect(historical).toEqual(['length:0', 'length:1', 'length:2', 'length:3']);
                expect(current).toEqual(['length:0', 'length:0', 'length:1', 'length:1', 'length:2', 'length:2', 'length:3', 'length:3', 'length:0', 'length:1', 'length:2', 'length:3']);
            });
            it.failing('retains the historical sequence of row-length reads for instrumented inputs', () => {
                expect(current).toEqual(historical);
            });
        });
    });

    it.each([
        ['A=[1 2;3 4]; B=[A,A;1 2 3 4]; B', '[1,2,1,2;\n3,4,3,4;\n1,2,3,4]\n'],
        ['C={1,2}; [C{:};3,4]', '[1,2;\n3,4]\n'],
        ['[size([1,2]),1;1 2 3]', '[1,2,1;\n1,2,3]\n'],
        ['[1:2;3 4]', '[1,2;\n3,4]\n'],
        ['[[1,2];3,4]', '[1,2;\n3,4]\n'],
        ['{[1,2];3}', '{[1,2];\n3}\n'],
        ['[[],1;2]', '[1;\n2]\n'],
    ])('retains legitimate expression-row expansion: %s', (source, suffix) => {
        const interpreter = Interpreter.Create();
        expect(interpreter.Unparse(interpreter.Execute(source)).endsWith(suffix)).toBe(true);
    });
});
