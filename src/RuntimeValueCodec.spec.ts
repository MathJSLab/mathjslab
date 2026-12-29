import { MultiArrayStorage } from './MultiArrayStorage';
import { CharString } from './CharString';
import { Complex, type ComplexType } from './Complex';
import { FunctionHandle } from './FunctionHandle';
import { MultiArray } from './MultiArray';
import { RuntimeValueCodec, RuntimeValueCodecError, runtimeValueCodecVersion, type EncodedRuntimeValue } from './RuntimeValueCodec';
import { Structure } from './Structure';

describe('RuntimeValueCodec', () => {
    describe('Decoder initialization compatibility', () => {
        test.each([
            [2, 2],
            [0, 3],
            [2, 0],
            [2, 3, 0],
        ])('preserves legacy type initialization for shape %j', (...dimensions: number[]) => {
            const source = new MultiArray(dimensions);
            const encoded = RuntimeValueCodec.encode(source);
            const decoded = RuntimeValueCodec.decode(encoded) as MultiArray;
            expect(decoded.type).toBeUndefined();
            expect(decoded.dimension).toEqual(source.dimension);
            expect(RuntimeValueCodec.encode(decoded)).toEqual(encoded);
        });
    });

    describe('Version 1 multidimensional wire characterization', () => {
        test.each([
            { dimensions: [2, 3, 2], engine: 'number' as const },
            { dimensions: [2, 3, 2], engine: 'decimal' as const },
            { dimensions: [2, 3, 1, 2], engine: 'number' as const },
            { dimensions: [2, 3, 1, 2], engine: 'decimal' as const },
            { dimensions: [2, 3, 1, 1, 2], engine: 'number' as const },
            { dimensions: [2, 3, 1, 1, 2], engine: 'decimal' as const },
        ])('preserves row/page wire order for $dimensions with $engine', ({ dimensions, engine }) => {
            const previous = Complex.engine;
            try {
                Complex.engine = engine;
                const input = new MultiArray(
                    dimensions,
                    [
                        [1, 3, 5],
                        [2, 4, 6],
                        [7, 9, 11],
                        [8, 10, 12],
                    ].map((row) => row.map((value) => Complex.create(value, -value))),
                );
                // This literal payload is an independent fixture for the existing protocol, not a new column-major format.
                const wire: EncodedRuntimeValue = {
                    type: 'array',
                    dimensions,
                    cell: false,
                    packed: {
                        real: new Float64Array([1, 3, 5, 2, 4, 6, 7, 9, 11, 8, 10, 12]),
                        imaginary: new Float64Array([-1, -3, -5, -2, -4, -6, -7, -9, -11, -8, -10, -12]),
                        numericType: new Uint8Array(12).fill(Complex.COMPLEX),
                    },
                };

                expect(runtimeValueCodecVersion).toBe(1);
                const encoded = RuntimeValueCodec.encode(input);
                expect(encoded).toEqual(wire);
                if (encoded.type !== 'array' || !encoded.packed) throw new Error('Expected packed array');
                const decoded = RuntimeValueCodec.decode(wire);
                expect(decoded).toBeInstanceOf(MultiArray);
                if (!(decoded instanceof MultiArray)) throw new Error('Expected decoded array');
                expect(decoded.dimension).toEqual(dimensions);
                expect(MultiArray.linearize(decoded).map((value) => Complex.realToNumber(value as ComplexType))).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
                expect(MultiArray.linearize(decoded).map((value) => Complex.imagToNumber(value as ComplexType))).toEqual([-1, -2, -3, -4, -5, -6, -7, -8, -9, -10, -11, -12]);

                Complex.realSet(input.array[MultiArrayStorage.rowColumnIndex(input.dimension, 0, 0)] as ComplexType, 99);
                expect(encoded.packed.real[0]).toBe(1);
                expect(Complex.realToNumber(decoded.array[MultiArrayStorage.rowColumnIndex(decoded.dimension, 0, 0)] as ComplexType)).toBe(1);
                encoded.packed.real[0] = 77;
                expect(Complex.realToNumber(input.array[MultiArrayStorage.rowColumnIndex(input.dimension, 0, 0)] as ComplexType)).toBe(99);
                wire.packed!.real[0] = 55;
                expect(Complex.realToNumber(decoded.array[MultiArrayStorage.rowColumnIndex(decoded.dimension, 0, 0)] as ComplexType)).toBe(1);
            } finally {
                Complex.engine = previous;
            }
        });

        test('keeps non-packable decimal components exact in row/page wire order', () => {
            const previous = Complex.engine;
            try {
                Complex.engine = 'decimal';
                const input = new MultiArray(
                    [2, 2, 2],
                    [
                        ['1.00000000000000000001', '3.00000000000000000003'],
                        ['2.00000000000000000002', '4.00000000000000000004'],
                        ['5.00000000000000000005', '7.00000000000000000007'],
                        ['6.00000000000000000006', '8.00000000000000000008'],
                    ].map((row) => row.map((value) => Complex.create(value))),
                );
                const wire: EncodedRuntimeValue = {
                    type: 'array',
                    dimensions: [2, 2, 2],
                    cell: false,
                    values: [
                        '1.00000000000000000001',
                        '3.00000000000000000003',
                        '2.00000000000000000002',
                        '4.00000000000000000004',
                        '5.00000000000000000005',
                        '7.00000000000000000007',
                        '6.00000000000000000006',
                        '8.00000000000000000008',
                    ].map((real) => ({ type: 'complex', real, imaginary: '0', numericType: Complex.REAL })),
                };

                expect(RuntimeValueCodec.encode(input)).toEqual(wire);
                expect(RuntimeValueCodec.transferables(wire)).toEqual([]);
                const decoded = RuntimeValueCodec.decode(wire);
                expect(decoded).toBeInstanceOf(MultiArray);
                if (!(decoded instanceof MultiArray)) throw new Error('Expected decoded array');
                expect(MultiArray.linearize(decoded).map((value) => (value as ComplexType).re.toString())).toEqual([
                    '1.00000000000000000001',
                    '2.00000000000000000002',
                    '3.00000000000000000003',
                    '4.00000000000000000004',
                    '5.00000000000000000005',
                    '6.00000000000000000006',
                    '7.00000000000000000007',
                    '8.00000000000000000008',
                ]);
            } finally {
                Complex.engine = previous;
            }
        });

        test('keeps numeric cells unpacked and preserves their N-D wire positions', () => {
            const input = new MultiArray(
                [2, 2, 2],
                [
                    [1, 3],
                    [2, 4],
                    [5, 7],
                    [6, 8],
                ].map((row) => row.map((value) => Complex.create(value))),
                true,
            );
            const wire: EncodedRuntimeValue = {
                type: 'array',
                dimensions: [2, 2, 2],
                cell: true,
                values: ['1', '3', '2', '4', '5', '7', '6', '8'].map((real) => ({ type: 'complex', real, imaginary: '0', numericType: Complex.REAL })),
            };

            expect(RuntimeValueCodec.encode(input)).toEqual(wire);
            expect(RuntimeValueCodec.transferables(wire)).toEqual([]);
            const decoded = RuntimeValueCodec.decode(wire);
            expect(decoded).toBeInstanceOf(MultiArray);
            if (!(decoded instanceof MultiArray)) throw new Error('Expected decoded cell array');
            expect(decoded.dimension).toEqual([2, 2, 2]);
            expect(decoded.isCell).toBe(true);
            expect(MultiArray.linearize(decoded).map((value) => Complex.realToNumber(value as ComplexType))).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
        });

        test.each([{ dimensions: [0, 3] }, { dimensions: [3, 0] }, { dimensions: [2, 3, 0] }, { dimensions: [2, 0, 2] }])(
            'preserves empty dimensions $dimensions in the wire payload',
            ({ dimensions }) => {
                const wire: EncodedRuntimeValue = {
                    type: 'array',
                    dimensions,
                    cell: false,
                    packed: { real: new Float64Array(0), imaginary: new Float64Array(0), numericType: new Uint8Array(0) },
                };

                expect(RuntimeValueCodec.encode(new MultiArray(dimensions))).toEqual(wire);
                const decoded = RuntimeValueCodec.decode(wire);
                expect(decoded).toBeInstanceOf(MultiArray);
                if (!(decoded instanceof MultiArray)) throw new Error('Expected decoded empty array');
                expect(decoded.dimension).toEqual(dimensions);
                expect(MultiArray.linearize(decoded)).toEqual([]);
            },
        );
    });

    test('preserves decimal precision, exponents and signed zero without lossy packing', () => {
        const previous = Complex.engine;
        try {
            Complex.engine = 'decimal';
            const input = new MultiArray([1, 3], [[Complex.create('1.00000000000000000001'), Complex.create('1e-999', '-1e999'), Complex.create('-0')]]);
            const encoded = RuntimeValueCodec.encode(input);
            expect(encoded.type).toBe('array');
            if (encoded.type !== 'array') throw new Error('Expected array');
            expect(encoded.packed).toBeUndefined();
            expect(RuntimeValueCodec.transferables(encoded)).toEqual([]);
            expect(RuntimeValueCodec.encode(RuntimeValueCodec.decode(encoded))).toEqual(encoded);
            expect(encoded.values?.[2]).toMatchObject({ real: '-0' });
        } finally {
            Complex.engine = previous;
        }
    });

    test('round-trips complex scalars, strings, arrays, cells, and structures', () => {
        const value = new MultiArray(
            [1, 4],
            [[Complex.create(2, 3), new CharString('text', "'"), new MultiArray([1, 1], [[Complex.create(7)]], true), new Structure({ answer: Complex.create(42) })]],
            true,
        );

        const decoded = RuntimeValueCodec.decode(RuntimeValueCodec.encode(value)) as MultiArray;

        expect(decoded).toBeInstanceOf(MultiArray);
        expect(decoded.dimension).toEqual([1, 4]);
        expect(decoded.isCell).toBe(true);
        expect(Complex.realToNumber(decoded.array[MultiArrayStorage.rowColumnIndex(decoded.dimension, 0, 0)] as never)).toBe(2);
        expect((decoded.array[MultiArrayStorage.rowColumnIndex(decoded.dimension, 0, 1)] as CharString).str).toBe('text');
        expect(decoded.array[MultiArrayStorage.rowColumnIndex(decoded.dimension, 0, 3)]).toBeInstanceOf(Structure);
    });

    test('rejects function handles explicitly', () => {
        expect(() => RuntimeValueCodec.encode(FunctionHandle.create('sin'))).toThrow(RuntimeValueCodecError);
    });

    test('packs dense numeric arrays into transferable buffers', () => {
        const value = new MultiArray([1, 3], [[Complex.create(1), Complex.create(2, 3), Complex.create(4)]]);
        const encoded = RuntimeValueCodec.encode(value);
        expect(encoded).toMatchObject({ type: 'array', packed: { real: new Float64Array([1, 2, 4]), imaginary: new Float64Array([0, 3, 0]) } });
        expect(RuntimeValueCodec.transferables(encoded)).toHaveLength(3);
        expect(RuntimeValueCodec.decode(encoded)).toBeInstanceOf(MultiArray);
    });
});
