/// <reference types="jest" />
import { BLAS } from './BLAS';
import { Complex, type ComplexType } from './Complex';
import { type MatrixRef, matrixRef, vectorRef } from './ArrayReference';
import { MultiArray } from './MultiArray';
import { MultiArrayStorage } from './MultiArrayStorage';
import { MatrixStorage } from './MatrixStorage';
import { LinearAlgebra } from './LinearAlgebra';
import { RuntimeValueCodec } from './RuntimeValueCodec';
import { matrixProduct } from './MatrixProduct';
import { legacyGemm } from '../test/helpers/LegacyGemm';
import { presentationRows } from '../test/helpers/ArrayStorage';

const numeric = (rows: number[][]): MultiArray =>
    new MultiArray(
        [rows.length, rows[0].length],
        rows.map((row) => row.map((value) => Complex.create(value))),
    );
const wire = (M: MultiArray) => RuntimeValueCodec.encode(M);
const referenceProduct = (A: MultiArray, B: MultiArray, alpha = Complex.one(), beta = Complex.zero(), initial?: ComplexType): MultiArray => {
    const rows = A.dimension[0],
        columns = B.dimension[1];
    const output = Array.from({ length: rows }, () => Array.from({ length: columns }, () => (initial ? Complex.copy(initial) : Complex.zero())));
    legacyGemm(alpha, presentationRows(A) as ComplexType[][], rows, A.dimension[1], presentationRows(B) as ComplexType[][], columns, beta, output);
    const result = new MultiArray([rows, columns]);
    MultiArrayStorage.assignRows(result, output);
    MultiArray.setType(result);
    return result;
};

describe.each(['number', 'decimal'] as const)('Canonical matrix multiplication (%s)', (backend) => {
    let previousBackend: typeof Complex.engine;
    let settings: typeof BLAS.settings;
    beforeEach(() => {
        previousBackend = Complex.engine;
        Complex.engine = backend;
        settings = { ...BLAS.settings };
    });
    afterEach(() => {
        jest.restoreAllMocks();
        BLAS.set(settings);
        Complex.engine = previousBackend;
    });

    it.each([Infinity, 0])('matches the frozen pre-migration arithmetic and codec at threshold %s', (blockThreshold) => {
        BLAS.set({ blockThreshold, blockSize: 2 });
        for (const [m, k, n] of [
            [2, 3, 4],
            [5, 7, 3],
            [1, 1, 1],
            [0, 3, 2],
            [2, 0, 3],
            [2, 3, 0],
            [0, 0, 0],
        ]) {
            const A = new MultiArray([m, k], (r, c) => Complex.create((r - c) / 7, (r + c) / 11));
            const B = new MultiArray([k, n], (r, c) => Complex.create((r + c) / 13, (r - c) / 17));
            const before = [wire(A), wire(B)],
                storage = A.array;
            const result = LinearAlgebra.mul(A, B);
            expect(wire(result)).toEqual(wire(referenceProduct(A, B)));
            expect([wire(A), wire(B)]).toEqual(before);
            expect(A.array).toBe(storage);
            expect(result.array).toHaveLength(m * n);
            expect(result.array.every(Complex.isInstanceOf)).toBe(true);
        }
    });

    it.each([Infinity, 0])('preserves cancellation signed zero and nonfinite results at threshold %s', (blockThreshold) => {
        BLAS.set({ blockThreshold, blockSize: 2 });
        for (const values of [
            [1e30, 1, -1e30],
            [-0, 0, -0],
            [Infinity, 0, -Infinity],
            [NaN, 1, 0],
        ]) {
            const A = numeric([values]),
                B = numeric([
                    [1, 2],
                    [1, -1],
                    [1, 0],
                ]);
            const result = LinearAlgebra.mul(A, B),
                expected = referenceProduct(A, B);
            expect(wire(result)).toEqual(wire(expected));
            result.array.forEach((value, i) => {
                expect(Object.is(Complex.realToNumber(value as ComplexType), Complex.realToNumber(expected.array[i] as ComplexType))).toBe(true);
                expect(Object.is(Complex.imagToNumber(value as ComplexType), Complex.imagToNumber(expected.array[i] as ComplexType))).toBe(true);
            });
        }
    });

    it.each([Infinity, 0])('retains existing alpha/beta branch behavior at threshold %s', (blockThreshold) => {
        BLAS.set({ blockThreshold, blockSize: 2 });
        for (const [alpha, beta] of [
            [0, 2],
            [2, 0],
            [2, 3],
            [1, 1],
        ]) {
            const A = numeric([
                    [1, 2],
                    [3, 4],
                ]),
                B = numeric([
                    [5, 6],
                    [7, 8],
                ]),
                C = new MultiArray([2, 2], Complex.create(5));
            matrixProduct(
                Complex.create(alpha),
                MultiArrayStorage.matrix(A) as MatrixRef<ComplexType>,
                MultiArrayStorage.matrix(B) as MatrixRef<ComplexType>,
                Complex.create(beta),
                MultiArrayStorage.matrix(C) as MatrixRef<ComplexType>,
            );
            MultiArray.setType(C);
            expect(wire(C)).toEqual(wire(referenceProduct(A, B, Complex.create(alpha), Complex.create(beta), Complex.create(5))));
        }
    });

    it.each([Infinity, 0])('writes a strided submatrix without packing or touching surrounding slots at threshold %s', (blockThreshold) => {
        BLAS.set({ blockThreshold, blockSize: 2 });
        const A = new MultiArray([5, 6], (r, c) => Complex.create(r + 10 * c));
        const B = new MultiArray([4, 5], (r, c) => Complex.create(2 * r - c));
        const C = new MultiArray([6, 6], Complex.create(-999));
        const a = MatrixStorage.submatrix(MultiArrayStorage.matrix(A) as MatrixRef<ComplexType>, 1, 2, 2, 3);
        const b = MatrixStorage.submatrix(MultiArrayStorage.matrix(B) as MatrixRef<ComplexType>, 0, 1, 3, 2);
        const c = MatrixStorage.submatrix(MultiArrayStorage.matrix(C) as MatrixRef<ComplexType>, 2, 3, 2, 2);
        const targets = new Set<number>();
        for (let j = 0; j < 2; j++)
            for (let i = 0; i < 2; i++) {
                const p = c.offset + i + j * c.leadingDimension;
                targets.add(p);
                c.data[p] = Complex.zero();
            }
        const original = C.array;
        matrixProduct(Complex.one(), a, b, Complex.zero(), c);
        expect(C.array).toBe(original);
        expect(c.data).toBe(C.array);
        for (let j = 0; j < 2; j++)
            for (let i = 0; i < 2; i++) {
                let expected = 0;
                for (let k = 0; k < 3; k++)
                    expected += Complex.realToNumber(a.data[a.offset + i + k * a.leadingDimension]) * Complex.realToNumber(b.data[b.offset + k + j * b.leadingDimension]);
                expect(Complex.realToNumber(c.data[c.offset + i + j * c.leadingDimension])).toBe(expected);
            }
        expect(C.array.filter((_value, i) => !targets.has(i)).map((value) => Complex.realToNumber(value as ComplexType))).toEqual(new Array(C.array.length - targets.size).fill(-999));
    });

    it('reads borrowed operands live and propagates an exception after direct destination writes', () => {
        BLAS.set({ blockThreshold: Infinity });
        const A = numeric([[1, 2]]),
            B = numeric([
                [3, 4],
                [5, 6],
            ]),
            C = numeric([[0, 0]]);
        const failure = new Error('operand access');
        const data = new Proxy(B.array as ComplexType[], {
            get(target, key, receiver) {
                if (key === '2') throw failure;
                return Reflect.get(target, key, receiver);
            },
        });
        const b = matrixRef(data, 2, 2),
            c = MultiArrayStorage.matrix(C) as MatrixRef<ComplexType>;
        expect(() => matrixProduct(Complex.one(), MultiArrayStorage.matrix(A) as MatrixRef<ComplexType>, b, Complex.zero(), c)).toThrow(failure);
        expect(Complex.realToNumber(C.array[0] as ComplexType)).toBe(13);
        expect(Complex.realToNumber(C.array[1] as ComplexType)).toBe(0);
    });

    it('supports signed increments and copies only selected vector positions', () => {
        const data = [1, 2, 3, 4, 5].map((value) => Complex.create(value));
        const selected = vectorRef(data, 4, 3, -2);
        expect(Complex.realToNumber(BLAS.dotu(selected, selected))).toBe(35);
        const copied = BLAS.copy(selected);
        expect(copied.data.map(Complex.realToNumber)).toEqual([5, 3, 1]);
        expect(copied.data[0]).not.toBe(data[4]);
        BLAS.scal(Complex.two(), selected);
        expect(data.map(Complex.realToNumber)).toEqual([2, 2, 6, 4, 10]);
    });

    it('preserves triangular solve ownership and unit-diagonal payload sharing', () => {
        const A = matrixRef([Complex.one()], 1, 1),
            input = [Complex.create(7)],
            B = matrixRef(input, 1, 1);
        const X = BLAS.trsm(A, B, { unitDiagonal: true });
        expect(X.data).not.toBe(input);
        expect(X.data[0]).toBe(input[0]);
        const x = BLAS.trsv(A, vectorRef(input), { unitDiagonal: true, uplo: 'upper', transA: 'N' });
        expect(x.data).not.toBe(input);
        expect(x.data[0]).toBe(input[0]);
    });
});
