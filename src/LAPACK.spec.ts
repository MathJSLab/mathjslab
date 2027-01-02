/// <reference types="jest" />
import { type MatrixRef } from './ArrayReference';
import { MatrixStorage } from './MatrixStorage';
import { MultiArrayStorage } from './MultiArrayStorage';

import { presentationRows } from '../test/helpers/ArrayStorage';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach } from '@jest/globals';
import { Complex, ComplexType, toNumber } from './Complex';
import { ComplexNumber } from './ComplexNumber';
import { CoreFunctions } from './CoreFunctions';
import { CharString } from './CharString';
import { MathOperation } from './MathOperation';
import { BLAS } from './BLAS';
import { LAPACK } from './LAPACK';
import { type TestOptions, LAPACKtest, EXPECT_TOL, DEFAULT_EIG_TOL } from './LAPACKtest';
import { Interpreter } from './Interpreter';
import { MultiArray } from './MultiArray';
import { LinearAlgebra } from './LinearAlgebra';

const __filenameMatch = __filename.match(new RegExp(`.*\\${path.sep}([^\\${path.sep}]+)\\.spec\\.([cm]?[jt]s)\$`))!;
const unitName = __filenameMatch[1];
const testExtension = __filenameMatch[2];

/**
 * Interpreter instance.
 */
let interpreter: Interpreter;

/**
 * Matrix samples.
 */
const matrixSample: Record<string, string> = {
    magic_01: '[ 1 ]',

    magic_02: '[ 4, 3; 1, 2 ]',

    magic_03: '[ 8, 1, 6; 3, 5, 7; 4, 9, 2 ]',

    magic_04: '[ 16, 2, 3, 13; 5, 11, 10, 8; 9, 7, 6, 12; 4, 14, 15, 1 ]',

    magic_05: '[ 17, 24, 1, 8, 15; 23, 5, 7, 14, 16; 4, 6, 13, 20, 22; 10, 12, 19, 21, 3; 11, 18, 25, 2, 9]',

    real_symmetric_simple_diagonalizable_2x2_01: '[2, 1; 1, 2]',

    real_symmetric_rational_2x2_01: '[1, 1/2; 1/2, 1]',

    real_symmetric_rational_3x3_01: `[  1, 1/2, 1/3;
                                      1/2,   1, 2/3;
                                      1/3, 2/3,   1]`,

    real_symmetric_rational_4x4_01: `[  1, 1/2, 1/3, 1/4;
                                      1/2,   1, 2/3, 1/2;
                                      1/3, 2/3,   1, 3/4;
                                      1/4, 1/2, 3/4,   1]`,

    real_repeated_eigenvalues_3x3_01: `[2, 1, 0;
                                        1, 2, 0;
                                        0, 0, 3]`,

    complex_general_3x2_01: `[ 1+0i,  0+0i;
                               0+0i,  1+0i;
                               1+1i, -1+0i]`,

    complex_general_3x2_02: `[ 1+0i,  2+1i;
                               0+1i,  1+0i;
                               3+0i, -1+1i]`,

    complex_general_3x3_01: `[ 2+0i,  1-1i,  3+2i;
                               4+1i,  5+0i,  6-1i;
                               1-2i,  0+1i,  3+0i]`,

    complex_general_3x3_02: `[ 2+0i,  1-1i,  0+0i;
                               4+2i,  3+0i,  1+0i;
                              -2+1i,  1+0i,  2+0i]`,

    complex_general_3x3_03: `[ 3+0i,  1-1i,  2+0i;
                               1+1i,  4+0i,  0+1i;
                               2+0i,  0-1i,  5+0i]`,

    complex_general_4x2_01: `[ 1 + 2i,   0.5 -  i;
                              -1 +  i,   2.0 + 0i;
                               0 + 1i,  -0.3 + 2i;
                               2 -  i,   1.0 +  i]`,

    complex_rhs_3x1_01: `[ 1 +   2i;
                          -3 + 0.5i;
                           2 -   1i ]`,

    complex_hermitian_2x2_01: `[1, 1+i;
                                1-i, 2];`,

    complex_hermitian_4x4_01: `[   2+  0i, 0.3+0.4i,  0.2-0.1i, -0.5+0.6i;
                                 0.3-0.4i,   3+  0i,  0.1+0.2i,  0.4-0.3i;
                                 0.2+0.1i, 0.1-0.2i,  2.5+  0i, -0.2+0.5i;
                                -0.5-0.6i, 0.4+0.3i, -0.2-0.5i,  1.8+  0i]`,

    complex_tridiagonal_3x3_01: `[   4,   1+i,   0;
                                   1-i,     3, 2-i;
                                     0,   2+i,   1]`,

    trsm_lower_2x2_01: `[1, 0;
                         2, 1]`,

    trsm_lower_3x3_01: `[ 2+0i, 0,     0;
                          1+1i, 3+0i,  0;
                          4-1i, 2+0i,  1+0i]`,

    trsm_upper_2x2_01: `[1, 2-i;
                         0, 1]`,

    trsm_upper_3x3_01: `[ 2+0i, 1-1i, 4+1i;
                          0,    3+0i, 2+0i;
                          0,    0,    1+0i]`,

    trsm_rhs_3x2_01: `[ 1+0i, 2-1i;
                        3+1i, 4+0i;
                        5+0i, 6+2i]`,
};

/**
 * Test for Hermitian / symmetric eigenvalue decomposition.
 *
 * Checks:
 *
 *  (1) Hermitian property:        || A − Aᴴ ||_F
 *  (2) Unitarity of eigenvectors: || Vᴴ V − I ||_F
 *  (3) Reality of eigenvalues:    max |Im(λᵢ)|
 *  (4) Eigen equation residual:   || A·V − V·D ||_F
 *
 * All checks are asserted against a tolerance.
 */
function expectHermetianEigenDecomposition(
    A: MultiArray | MatrixRef<ComplexType>,
    V: MultiArray | MatrixRef<ComplexType>,
    D: MultiArray | ComplexType[] | MatrixRef<ComplexType>,
    options: TestOptions = {},
): void {
    options = LAPACKtest.setTestOptions(options);
    const { tol = DEFAULT_EIG_TOL, print, frobenius, Aid, Vid, Did } = options;
    console.log('=== Hermitian Eigen decomposition test ===');
    A = LAPACKtest.array_to_multiarray(A);
    V = LAPACKtest.array_to_multiarray(V);
    D = LAPACKtest.array_or_vector_to_diagonal_multiarray(D);
    if (print) {
        console.log('--- Inputs ---');
        LAPACKtest.print_matrix(A, Aid, interpreter);
        LAPACKtest.print_matrix(V, Vid, interpreter);
        LAPACKtest.print_matrix(D, Did, interpreter);
    }
    let result = LAPACKtest.testHermitian(A, options);
    expect(result.norm).toBeLessThanOrEqual(tol!);
    result = LAPACKtest.testUnitarity(V, options);
    if (frobenius) expect(result.norm).toBeLessThanOrEqual(tol!);
    expect(result.maxErr).toBeLessThanOrEqual(tol!);
    result = LAPACKtest.testRealEigenvalues(D, options);
    expect(result.maxErr).toBeLessThanOrEqual(tol!);
    result = LAPACKtest.testEigenResidual(A, V, D, options);
    if (frobenius) expect(result.norm).toBeLessThanOrEqual(tol!);
    expect(result.maxErr).toBeLessThanOrEqual(tol!);
}

/**
 * Testing the 'eig' function. Executes:
 * > clear
 * > A = <argument>
 * > [V,D] = eig(A)
 *
 * Next, it verifies the validity of the eigen decomposition.
 * @param A
 * @param options
 */
function testHermitianEigenDecomposition(A: string, options: TestOptions = { Aid: 'A' }) {
    options = LAPACKtest.setTestOptions(options);
    interpreter.Execute('clear');
    interpreter.Execute(`${options.Aid} = ${A}`);
    interpreter.Execute(`[V,D] = eig(${options.Aid})`);
    const Am = interpreter.Execute(options.Aid!).list[0];
    const Vm = interpreter.Execute('V').list[0];
    const Dm = interpreter.Execute('D').list[0];
    expectHermetianEigenDecomposition(Am, Vm, Dm, options);
}

/**
 * Tests internal invariants of the Jacobi real symmetric eigensolver.
 *
 * This helper does NOT test the full residual A*V - V*D.
 * It only checks:
 *  - diagonalization of the returned D
 *  - orthogonality of V
 *  - reality of eigenvalues
 * @param A
 * @param options
 */
function expectJacobiDiagonalization(A: MultiArray | MatrixRef<ComplexType>, options: TestOptions = {}) {
    options = LAPACKtest.setTestOptions(options);
    const { tol, maxIter, print, frobenius } = options;
    A = LAPACKtest.array_to_multiarray(A);
    if (print) {
        console.log('--- Jacobi real symmetric eigen solver test ---\n' + `maxIterations = ${maxIter}, tol = ${tol}`);
    }
    const { D, V } = LAPACK.jacobi_real_symmetric_dense(MultiArrayStorage.matrix(A) as MatrixRef<ComplexType>, maxIter, tol);
    let result = LAPACKtest.testOffDiagonal(D, options);
    expect(result.dim![0]).toBe(result.dim![1]);
    expect(result.maxErr).toBeLessThanOrEqual(tol!);
    result = LAPACKtest.testOrthogonal(V, options);
    expect(result.dim![0]).toBe(result.dim![1]);
    if (frobenius) expect(result.norm).toBeLessThanOrEqual(tol!);
    expect(result.maxErr).toBeLessThanOrEqual(tol!);
    result = LAPACKtest.testRealEigenvalues(D, options);
    expect(result.maxErr).toBeLessThanOrEqual(tol!);
}

/**
 *
 * @param A
 * @param options
 */
function testJacobiDiagonalization(A: string, options: TestOptions = { Aid: 'A' }) {
    options = LAPACKtest.setTestOptions(options);
    const { Aid } = options;
    interpreter.Execute('clear');
    interpreter.Execute(`${Aid} = ${A}`);
    const S = interpreter.Execute(Aid!).list[0];
    expectJacobiDiagonalization(S, options);
}

function expectComplexCloseTo(A: ComplexType, B: ComplexType, tol: number = EXPECT_TOL) {
    expect(Math.abs(Complex.realToNumber(Complex.sub(B, A)))).toBeLessThan(tol);
    expect(Math.abs(Complex.imagToNumber(Complex.sub(B, A)))).toBeLessThan(tol);
}

/**
 * Compare two matrices numerically (real + imaginary parts)
 */
function expectMatrixClose(A: MultiArray | MatrixRef<ComplexType> | ComplexType[][], B: MultiArray | MatrixRef<ComplexType> | ComplexType[][], tol = EXPECT_TOL) {
    A = LAPACKtest.array_to_multiarray(A);
    B = LAPACKtest.array_to_multiarray(B);
    expect(A.dimension[0]).toBe(B.dimension[0]);
    expect(A.dimension[1]).toBe(B.dimension[1]);
    for (let i = 0; i < A.dimension[0]; i++) {
        for (let j = 0; j < A.dimension[1]; j++) {
            const ar = toNumber((A.array[MultiArrayStorage.rowColumnIndex(A.dimension, i, j)] as ComplexType).re);
            const ai = toNumber((A.array[MultiArrayStorage.rowColumnIndex(A.dimension, i, j)] as ComplexType).im);
            const br = toNumber((B.array[MultiArrayStorage.rowColumnIndex(B.dimension, i, j)] as ComplexType).re);
            const bi = toNumber((B.array[MultiArrayStorage.rowColumnIndex(B.dimension, i, j)] as ComplexType).im);
            expect(Math.abs(ar - br)).toBeLessThan(tol);
            expect(Math.abs(ai - bi)).toBeLessThan(tol);
        }
    }
}

function normalizedResidual(A: MultiArray, X: MultiArray, B: MultiArray): number {
    const AX = MathOperation.mtimes(A, X) as MultiArray;
    const R = MathOperation.minus(AX, B) as MultiArray;
    const num = LAPACKtest.frobenius_norm(R);
    const normA = LAPACKtest.frobenius_norm(A);
    const normX = LAPACKtest.frobenius_norm(X);
    if (normA === 0 || normX === 0) {
        return num; // Safe fallback; tests do not normally exercise this path.
    }
    return num / (normA * normX);
}

function solveUpperTriangular(R: MultiArray, B: MultiArray): MultiArray {
    const n = R.dimension[1]; // assume square upper block
    const nrhs = B.dimension[1];
    const Y = MultiArray.copy(B) as MultiArray;
    for (let j = 0; j < nrhs; j++) {
        for (let i = n - 1; i >= 0; i--) {
            let acc = Y.array[MultiArrayStorage.rowColumnIndex(Y.dimension, i, j)] as ComplexType;
            for (let k = i + 1; k < n; k++) {
                acc = Complex.sub(
                    acc,
                    Complex.mul(R.array[MultiArrayStorage.rowColumnIndex(R.dimension, i, k)] as ComplexType, Y.array[MultiArrayStorage.rowColumnIndex(Y.dimension, k, j)] as ComplexType),
                );
            }
            acc = Complex.rdiv(acc, R.array[MultiArrayStorage.rowColumnIndex(R.dimension, i, i)] as ComplexType);
            Y.array[MultiArrayStorage.rowColumnIndex(Y.dimension, i, j)] = acc;
        }
    }
    MultiArray.setType(Y);
    return Y;
}

function extractR(A: MultiArray): MultiArray {
    const m = A.dimension[0];
    const n = A.dimension[1];
    const k = Math.min(m, n);
    const R = MultiArray.copy(A);
    // Zero rows below k
    for (let i = k; i < m; i++) {
        for (let j = 0; j < n; j++) {
            R.array[MultiArrayStorage.rowColumnIndex(R.dimension, i, j)] = Complex.zero();
        }
    }
    LAPACK.triu_inplace(R);
    return R;
}

/**
 * LAPACK test suite.
 */
describe(`${unitName} unit test (.${testExtension} test file).`, () => {
    beforeAll(() => {
        interpreter = Interpreter.Create();
    });

    describe('Behavior', () => {
        it(`${unitName}, BLAS and LAPACKtest should be defined.`, () => {
            expect(BLAS).toBeDefined();
            expect(BLAS.functions).toBeDefined();
            expect(LAPACK).toBeDefined();
            expect(LAPACK.functions).toBeDefined();
            expect(LAPACKtest).toBeDefined();
        });

        it('Interpreter should be instatiated and should parse, evaluate and unparse a simple real expression (interpreter test).', () => {
            expect(interpreter).toBeInstanceOf(Interpreter);
            const tree = interpreter.Parse('1+2*3');
            const value = interpreter.Evaluate(tree);
            const unparsed = interpreter.Unparse(tree);
            expect(Complex.realToNumber(value.list[0])).toBe(7);
            expect(unparsed === '1+2*3\n').toBe(true);
        });

        it('LinearAlgebra.pagetranspose should transpose each N-D page in logical storage order.', () => {
            const source = new MultiArray([2, 3, 2], (...subscript) => Complex.create(100 * subscript[2] + 10 * subscript[0] + subscript[1]));
            const transposed = LinearAlgebra.pagetranspose(source) as MultiArray;

            expect(transposed.dimension).toEqual([3, 2, 2]);
            expect(MultiArray.linearize(transposed).map((value) => Complex.realToNumber(value as ComplexType))).toEqual([111, 112, 113, 121, 122, 123, 211, 212, 213, 221, 222, 223]);
        });

        it('LinearAlgebra.pagectranspose should conjugate numeric pages without touching cell contents.', () => {
            const complexSource = new MultiArray([2, 2, 2], (...subscript) => Complex.create(10 * subscript[2] + subscript[0], subscript[1]));
            const conjugated = LinearAlgebra.pagectranspose(complexSource) as MultiArray;
            expect(conjugated.dimension).toEqual([2, 2, 2]);
            expect(MultiArray.linearize(conjugated).map((value) => [Complex.realToNumber(value as ComplexType), Complex.imagToNumber(value as ComplexType)])).toEqual([
                [11, -1],
                [11, -2],
                [12, -1],
                [12, -2],
                [21, -1],
                [21, -2],
                [22, -1],
                [22, -2],
            ]);

            const cellSource = new MultiArray([1, 2, 2], (...subscript) => Complex.create(100 * subscript[2] + subscript[1], subscript[0]), true);
            const cellTransposed = LinearAlgebra.pagectranspose(cellSource) as MultiArray;
            expect(cellTransposed.dimension).toEqual([2, 1, 2]);
            expect(MultiArray.linearize(cellTransposed).map((value) => [Complex.realToNumber(value as ComplexType), Complex.imagToNumber(value as ComplexType)])).toEqual([
                [101, 1],
                [102, 1],
                [201, 1],
                [202, 1],
            ]);
        });

        it('LinearAlgebra.pagemtimes should multiply corresponding pages and broadcast page dimensions.', () => {
            const left = interpreter.Execute('cat(3, [1, 2; 3, 4], [5, 6; 7, 8])').list[0] as MultiArray;
            const right = interpreter.Execute('cat(3, [2, 0; 1, 2], [1, 1; 0, 1])').list[0] as MultiArray;
            const pageProduct = LinearAlgebra.pagemtimes(left, right) as MultiArray;

            expect(pageProduct.dimension).toEqual([2, 2, 2]);
            expect(MultiArray.linearize(pageProduct).map((value) => Complex.realToNumber(value as ComplexType))).toEqual([4, 10, 4, 8, 5, 7, 11, 15]);

            const singletonPages = interpreter.Execute('reshape(1:4, [2, 2, 1])').list[0] as MultiArray;
            const broadcastPages = interpreter.Execute('cat(4, eye(2), 2*eye(2), 3*eye(2))').list[0] as MultiArray;
            const broadcastProduct = LinearAlgebra.pagemtimes(singletonPages, broadcastPages) as MultiArray;

            expect(broadcastProduct.dimension).toEqual([2, 2, 1, 3]);
            expect(MultiArray.linearize(broadcastProduct).map((value) => Complex.realToNumber(value as ComplexType))).toEqual([1, 2, 3, 4, 2, 4, 6, 8, 3, 6, 9, 12]);
        });

        it('LinearAlgebra.pagemtimes should honor page-wise transpose options.', () => {
            const left = interpreter.Execute('cat(3, [1+1i, 2; 3, 4], [5, 6; 7, 8])').list[0] as MultiArray;
            const right = interpreter.Execute('cat(3, [1, 0; 0, 1], [2, 0; 0, 2])').list[0] as MultiArray;
            const plainTranspose = LinearAlgebra.pagemtimes(left, new CharString('transpose'), right, new CharString('none')) as MultiArray;
            const conjugateTranspose = LinearAlgebra.pagemtimes(left, new CharString('ctranspose'), right, new CharString('none')) as MultiArray;

            expect(MultiArray.linearize(plainTranspose).map((value) => [Complex.realToNumber(value as ComplexType), Complex.imagToNumber(value as ComplexType)])).toEqual([
                [1, 1],
                [2, 0],
                [3, 0],
                [4, 0],
                [10, 0],
                [12, 0],
                [14, 0],
                [16, 0],
            ]);
            expect(MultiArray.linearize(conjugateTranspose).map((value) => [Complex.realToNumber(value as ComplexType), Complex.imagToNumber(value as ComplexType)])).toEqual([
                [1, -1],
                [2, 0],
                [3, 0],
                [4, 0],
                [10, 0],
                [12, 0],
                [14, 0],
                [16, 0],
            ]);
            expect(() => LinearAlgebra.pagemtimes(left, new CharString('bad'), right, new CharString('none'))).toThrow(
                "pagemtimes: transpose options must be 'none', 'transpose', or 'ctranspose'.",
            );
        });

        it('LinearAlgebra.pageinv should invert each square matrix page.', () => {
            const source = interpreter.Execute('cat(3, [2, 0; 0, 4], [1, 2; 0, 1])').list[0] as MultiArray;
            const pageinv = LinearAlgebra.pageinv(source);
            const inverse = pageinv.selector(pageinv.handler(1), 0) as MultiArray;
            const reciprocalCondition = pageinv.selector(pageinv.handler(2), 1) as MultiArray;

            expect(inverse.dimension).toEqual([2, 2, 2]);
            expect(MultiArray.linearize(inverse).map((value) => Complex.realToNumber(value as ComplexType))).toEqual([0.5, 0, 0, 0.25, 1, 0, -2, 1]);
            expect(reciprocalCondition.dimension).toEqual([1, 1, 2]);
            expect(MultiArray.linearize(reciprocalCondition).map((value) => Complex.realToNumber(value as ComplexType))).toEqual([0.5, 1 / 9]);

            const singular = interpreter.Execute('cat(3, eye(2), [1, 2; 2, 4])').list[0] as MultiArray;
            const singularReturn = LinearAlgebra.pageinv(singular);
            const singularInverse = singularReturn.selector(singularReturn.handler(1), 0) as MultiArray;
            const singularReciprocalCondition = singularReturn.selector(singularReturn.handler(2), 1) as MultiArray;
            expect(Complex.realToNumber(singularInverse.array[MultiArrayStorage.rowColumnIndex(singularInverse.dimension, 2, 0)] as ComplexType)).toBe(Infinity);
            expect(Complex.realToNumber(singularReciprocalCondition.array[MultiArrayStorage.rowColumnIndex(singularReciprocalCondition.dimension, 1, 0)] as ComplexType)).toBe(0);
            expect(() => LinearAlgebra.pageinv(interpreter.Execute('ones(2, 3, 2)').list[0]).handler(1)).toThrow('pageinv: each page must be a square matrix');
        });

        it('LinearAlgebra.pagemldivide and pagemrdivide should solve each page with page expansion and transpose options.', () => {
            const divisor = interpreter.Execute('cat(3, [2, 0; 0, 4], [1, 2; 0, 1])').list[0] as MultiArray;
            const rightHandSide = interpreter.Execute('cat(3, [2, 8; 6, 16], [3, 5; 7, 11])').list[0] as MultiArray;
            const leftReturn = LinearAlgebra.pagemldivide(divisor, rightHandSide);
            const rightReturn = LinearAlgebra.pagemrdivide(rightHandSide, divisor);
            const leftSolution = leftReturn.selector(leftReturn.handler(1), 0) as MultiArray;
            const rightSolution = rightReturn.selector(rightReturn.handler(1), 0) as MultiArray;
            const leftReciprocalCondition = leftReturn.selector(leftReturn.handler(2), 1) as MultiArray;
            const rightReciprocalCondition = rightReturn.selector(rightReturn.handler(2), 1) as MultiArray;

            expect(leftSolution.dimension).toEqual([2, 2, 2]);
            expect(MultiArray.linearize(leftSolution).map((value) => Complex.realToNumber(value as ComplexType))).toEqual([1, 1.5, 4, 4, -11, 7, -17, 11]);
            expect(rightSolution.dimension).toEqual([2, 2, 2]);
            expect(MultiArray.linearize(rightSolution).map((value) => Complex.realToNumber(value as ComplexType))).toEqual([1, 3, 2, 4, 3, 7, -1, -3]);
            expect(MultiArray.linearize(leftReciprocalCondition).map((value) => Complex.realToNumber(value as ComplexType))).toEqual([0.5, 1 / 9]);
            expect(MultiArray.linearize(rightReciprocalCondition).map((value) => Complex.realToNumber(value as ComplexType))).toEqual([0.5, 1 / 9]);

            const broadcastDivisor = interpreter.Execute('reshape([2, 0; 0, 4], [2, 2, 1])').list[0] as MultiArray;
            const broadcastReturn = LinearAlgebra.pagemldivide(broadcastDivisor, rightHandSide);
            const broadcastSolution = broadcastReturn.selector(broadcastReturn.handler(1), 0) as MultiArray;
            expect(broadcastSolution.dimension).toEqual([2, 2, 2]);
            expect(MultiArray.linearize(broadcastSolution).map((value) => Complex.realToNumber(value as ComplexType))).toEqual([1, 1.5, 4, 4, 1.5, 1.75, 2.5, 2.75]);

            const transposeDivisor = interpreter.Execute('[1, 2; 0, 1]').list[0] as MultiArray;
            const transposeRightHandSide = interpreter.Execute('[3, 5; 7, 11]').list[0] as MultiArray;
            const leftTransposeReturn = LinearAlgebra.pagemldivide(transposeDivisor, new CharString('transpose'), transposeRightHandSide);
            const rightTransposeReturn = LinearAlgebra.pagemrdivide(transposeRightHandSide, transposeDivisor, new CharString('transpose'));
            const leftTransposeSolution = leftTransposeReturn.selector(leftTransposeReturn.handler(1), 0) as MultiArray;
            const rightTransposeSolution = rightTransposeReturn.selector(rightTransposeReturn.handler(1), 0) as MultiArray;
            expect(MultiArray.linearize(leftTransposeSolution).map((value) => Complex.realToNumber(value as ComplexType))).toEqual([3, 1, 5, 1]);
            expect(MultiArray.linearize(rightTransposeSolution).map((value) => Complex.realToNumber(value as ComplexType))).toEqual([-7, -15, 5, 11]);

            const rectangular = interpreter.Execute('cat(3, [1, 0; 0, 1; 1, 1], [1, 0; 0, 1; 1, 1])').list[0] as MultiArray;
            const rectangularRightHandSide = interpreter.Execute('cat(3, [1; 2; 3], [2; 4; 6])').list[0] as MultiArray;
            const rectangularReturn = LinearAlgebra.pagemldivide(rectangular, rectangularRightHandSide);
            const rectangularSolution = rectangularReturn.selector(rectangularReturn.handler(1), 0) as MultiArray;
            const rectangularReciprocalCondition = rectangularReturn.selector(rectangularReturn.handler(2), 1) as MultiArray;
            expect(rectangularSolution.dimension).toEqual([2, 1, 2]);
            expect(MultiArray.linearize(rectangularSolution).map((value) => Complex.realToNumber(value as ComplexType))).toEqual([1, 2, 2, 4]);
            for (const value of MultiArray.linearize(rectangularReciprocalCondition)) {
                expect(Complex.realToNumber(value as ComplexType)).toBeCloseTo(1 / Math.sqrt(3), 12);
            }
        });

        describe('Hermitian property checks', () => {
            it('Hermitian property test (complex matrix).', () => {
                interpreter.Execute('clear');
                interpreter.Execute(`H = ${matrixSample['complex_hermitian_2x2_01']}`);
                const H = interpreter.Execute('H').list[0];
                LAPACKtest.print_matrix(H, 'H', interpreter);
                const { norm } = LAPACKtest.testHermitian(H, { tol: EXPECT_TOL });
                expect(norm).toBeLessThanOrEqual(EXPECT_TOL);
            });
        });

        describe('Jacobi eigensolver', () => {
            it('Jacobi orthogonal diagonalization — symmetric rational test matrix.', () => {
                testJacobiDiagonalization(matrixSample['real_symmetric_rational_4x4_01'], { Aid: 'S' });
            });

            it('Jacobi orthogonal diagonalization — diagonal matrix.', () => {
                testJacobiDiagonalization('diag([1,2,3,4])', { Aid: 'D' });
            });

            it('Jacobi orthogonal diagonalization — repeated eigenvalues.', () => {
                testJacobiDiagonalization(matrixSample['real_repeated_eigenvalues_3x3_01'], { Aid: 'A' });
            });

            it('Eigenproblem solver for real symmetric matrices.', () => {
                testHermitianEigenDecomposition(matrixSample['real_symmetric_rational_4x4_01'], { Aid: 'S' });
            });

            it('Eigenproblem for simple diagonalizable symmetric matrix.', () => {
                interpreter.Execute('clear');
                interpreter.Execute(`A = ${matrixSample['real_symmetric_simple_diagonalizable_2x2_01']}`);
                interpreter.Execute('[V,D] = eig(A)');
                const A = interpreter.Execute('A').list[0];
                const V = interpreter.Execute('V').list[0];
                const D = interpreter.Execute('D').list[0];
                LAPACKtest.print_matrix(A, 'A', interpreter);
                LAPACKtest.print_matrix(V, 'V', interpreter);
                LAPACKtest.print_matrix(D, 'D', interpreter);
                const options: TestOptions = { frobenius: true };
                // Unitarity test
                let result = LAPACKtest.testUnitarity(V, options);
                expect(result.norm).toBeLessThanOrEqual(EXPECT_TOL);
                expect(result.maxErr).toBeLessThanOrEqual(EXPECT_TOL);
                // Test real eigenvalues
                result = LAPACKtest.testRealEigenvalues(D);
                expect(result.maxErr).toBeLessThanOrEqual(EXPECT_TOL);
                // Residual test
                const diff = interpreter.Execute('A*V-V*D').list[0];
                const norm = LAPACKtest.frobenius_norm(diff);
                console.log(`|| A·V − V·D ||_F = ${norm.toExponential(6)}`);
                // Norm of residual
                expect(norm).toBeLessThanOrEqual(EXPECT_TOL);
            });

            it('Jacobi eigensolver — consistency with eig.', () => {
                interpreter.Execute('clear');
                interpreter.Execute(`A = rand(5);
                    A = (A + A') / 2;`);
                interpreter.Execute('[V0,D0] = eig(A)');
                const A = interpreter.Execute('A').list[0];
                const D0 = interpreter.Execute('D0').list[0];
                const { D } = LAPACK.jacobi_real_symmetric_dense(MultiArrayStorage.matrix(A) as MatrixRef<ComplexType>, 300, EXPECT_TOL);
                const diagJacobi = LAPACK.diag(D.slice().sort((a, b) => Complex.realToNumber(a) - Complex.realToNumber(b)));
                const diagEig = D0 as MultiArray;
                const diagJacobiM = new MultiArray(diagJacobi.dimension);
                MultiArrayStorage.assignMatrix(diagJacobiM, diagJacobi);
                const diagEigM = new MultiArray(diagEig.dimension);
                MultiArrayStorage.assignMatrix(diagEigM, diagEig);
                const diff = MathOperation.minus(diagJacobiM, diagEigM) as MultiArray;
                const err = LAPACKtest.frobenius_norm(diff);
                console.log(`|| λ_jacobi − λ_eig ||_F = ${err.toExponential(6)}`);
                expect(err).toBeLessThan(EXPECT_TOL);
            });
        });

        describe('Hermitian tridiagonal decomposition', () => {
            it('Builds a correct dense Hermitian matrix from tridiagonal data (sanity check).', () => {
                // Example:
                // diag     = [1, 2, 3]
                // offdiag  = [4 + i, 5 - 2i]
                //
                // Expected matrix:
                // [ 1        4+i       0      ]
                // [ 4-i      2        5-2i    ]
                // [ 0        5+2i      3      ]
                const diag = [Complex.create(1), Complex.create(2), Complex.create(3)];
                const offdiag = [Complex.create(4, 1), Complex.create(5, -2)];
                const T = LAPACK.tridiagonal_hermitian_to_dense(diag, offdiag);
                // Diagonal
                expect(Complex.toBoolean(Complex.eq(T.data[T.offset + 0 + 0 * T.leadingDimension], diag[0]))).toBe(true);
                expect(Complex.toBoolean(Complex.eq(T.data[T.offset + 1 + 1 * T.leadingDimension], diag[1]))).toBe(true);
                expect(Complex.toBoolean(Complex.eq(T.data[T.offset + 2 + 2 * T.leadingDimension], diag[2]))).toBe(true);
                // Superdiagonal
                expect(Complex.toBoolean(Complex.eq(T.data[T.offset + 0 + 1 * T.leadingDimension], offdiag[0]))).toBe(true);
                expect(Complex.toBoolean(Complex.eq(T.data[T.offset + 1 + 2 * T.leadingDimension], offdiag[1]))).toBe(true);
                // Subdiagonal (Hermitian conjugate)
                expect(Complex.toBoolean(Complex.eq(T.data[T.offset + 1 + 0 * T.leadingDimension], Complex.conj(offdiag[0])))).toBe(true);
                expect(Complex.toBoolean(Complex.eq(T.data[T.offset + 2 + 1 * T.leadingDimension], Complex.conj(offdiag[1])))).toBe(true);
                // Zeros outside tridiagonal band
                expect(Complex.toBoolean(Complex.eq(T.data[T.offset + 0 + 2 * T.leadingDimension], Complex.zero()))).toBe(true);
                expect(Complex.toBoolean(Complex.eq(T.data[T.offset + 2 + 0 * T.leadingDimension], Complex.zero()))).toBe(true);
            });

            it('hetrd — reduces a hermitian matrix to tridiagonal form (structural test).', () => {
                interpreter.Execute('clear');
                interpreter.Execute(`A = ${matrixSample['complex_tridiagonal_3x3_01']}`);
                const A = interpreter.Execute('A').list[0];
                // Perform tridiagonal reduction
                const { diag, offdiag } = LAPACK.hetrd(A);
                // Basic shape checks
                expect(diag.length).toBe(3);
                expect(offdiag.length).toBe(2);
                // Rebuild dense tridiagonal matrix
                const T = LAPACK.tridiagonal_hermitian_to_dense(diag, offdiag);
                // Check tridiagonal structure explicitly
                expect(Complex.toBoolean(Complex.eq(T.data[T.offset + 0 + 2 * T.leadingDimension], Complex.zero()))).toBe(true);
                expect(Complex.toBoolean(Complex.eq(T.data[T.offset + 2 + 0 * T.leadingDimension], Complex.zero()))).toBe(true);
                // Check Hermitian property
                expect(Complex.toBoolean(Complex.eq(T.data[T.offset + 1 + 0 * T.leadingDimension], Complex.conj(T.data[T.offset + 0 + 1 * T.leadingDimension])))).toBe(true);
                expect(Complex.toBoolean(Complex.eq(T.data[T.offset + 2 + 1 * T.leadingDimension], Complex.conj(T.data[T.offset + 1 + 2 * T.leadingDimension])))).toBe(true);
            });

            it('hetrd + ungtr — reconstruct the original Hermitian matrix. (A − Q·T·Qᴴ ≈ 0)', () => {
                interpreter.Execute('clear');
                interpreter.Execute(`A = ${matrixSample['complex_tridiagonal_3x3_01']}`);
                const A0 = interpreter.Execute('A').list[0];
                // Working copy (will be overwritten by hetrd)
                const A1 = MultiArray.copy(A0);
                // Tridiagonal reduction
                const { taus } = LAPACK.hetrd(A1);
                // Generate unitary matrix Q from Householder vectors
                const Q = LAPACK.ungtr(A1, taus);
                // Reconstruction error
                const result = LAPACKtest.testHermitianTridiagonalReconstruction(A0, Q, A1);
                // Numerical tolerance
                expect(result.norm).toBeLessThan(EXPECT_TOL);
            });

            it('hetrd — produces a tridiagonal matrix and preserves Hermitian similarity. (A = Q·T·Qᴴ)', () => {
                interpreter.Execute('clear');
                interpreter.Execute(`A = ${matrixSample['complex_tridiagonal_3x3_01']}`);
                const A0 = interpreter.Execute('A').list[0];
                // Working copy (will be overwritten by hetrd)
                const A1 = MultiArray.copy(A0);
                // Tridiagonal reduction
                const { taus } = LAPACK.hetrd(A1);
                // 1) Structural test: A1 must be tridiagonal
                const offTri = LAPACKtest.testTridiagonality(A1, {
                    Did: 'A_tridiag',
                });
                expect(offTri.norm!).toBeLessThan(EXPECT_TOL);
                // 2) Generate unitary matrix Q from Householder vectors
                const Q = LAPACK.ungtr(A1, taus);
                // 3) Reconstruction test: || A0 − Q A1 Qᴴ ||_F
                const result = LAPACKtest.testHermitianTridiagonalReconstruction(A0, Q, A1, { Aid: 'A0' });
                expect(result.norm).toBeLessThan(EXPECT_TOL);
            });

            it('steqr — diagonalizes a Hermitian tridiagonal matrix via unitary similarity', () => {
                interpreter.Execute('clear');
                /* Hermitian tridiagonal matrix (already tridiagonal!) */
                interpreter.Execute(`T = ${matrixSample['complex_tridiagonal_3x3_01']}`);
                const T0 = interpreter.Execute('T').list[0] as MultiArray;
                /* Extract diagonal and off-diagonal */
                const diag = LAPACK.from_diag(MultiArrayStorage.matrix(T0) as MatrixRef<ComplexType>);
                const offdiag = LAPACK.from_diag(MultiArrayStorage.matrix(T0) as MatrixRef<ComplexType>, 1);
                /* STEQR: T = V·D·Vᴴ */
                const { D, V } = LAPACK.steqr_vectors(diag, offdiag);
                /* Build D as a diagonal matrix */
                const Lambda = LAPACK.diag(D);
                /* 1) Structural test: Λ must be diagonal */
                const offDiagLambda = LAPACKtest.testTridiagonality(Lambda, { Did: 'Lambda' });
                expect(offDiagLambda.norm!).toBeLessThan(EXPECT_TOL);
                /* 2) V must be unitary: Vᴴ·V = I */
                const Vmat = LAPACKtest.array_to_multiarray(V);
                const VH = MathOperation.ctranspose(Vmat) as MultiArray;
                const VHV = MathOperation.mtimes(VH, Vmat) as MultiArray;
                const I = LAPACKtest.array_to_multiarray(LAPACK.eye([Vmat.dimension[0], Vmat.dimension[0]]));
                const unitaryError = MathOperation.minus(VHV, I) as MultiArray;
                const unitaryNorm = LAPACKtest.frobenius_norm(unitaryError);
                expect(unitaryNorm).toBeLessThan(EXPECT_TOL);
                /* 3) Spectral reconstruction: T = V·Λ·Vᴴ */
                const VL = MathOperation.mtimes(Vmat, LAPACKtest.array_to_multiarray(Lambda)) as MultiArray;
                const VLVH = MathOperation.mtimes(VL, VH) as MultiArray;
                const reconError = MathOperation.minus(T0, VLVH) as MultiArray;
                const reconNorm = LAPACKtest.frobenius_norm(reconError);
                expect(reconNorm).toBeLessThan(EXPECT_TOL);
            });

            it('eig — Hermitian eigen-decomposition satisfies A = V·Λ·Vᴴ', () => {
                interpreter.Execute('clear');
                /* General Hermitian matrix */
                interpreter.Execute(`A = ${matrixSample['complex_hermitian_4x4_01']}`);
                const A0 = interpreter.Execute('A').list[0] as MultiArray;
                /* EIG (Hermitian) */
                const { V, D } = LAPACK.eig_hermitian(A0, true);
                console.log('D =', MultiArray.unparse(D, interpreter));
                console.log('V =', MultiArray.unparse(V!, interpreter));
                /* Build Λ */
                /* 1) Λ must be diagonal */
                const offDiagLambda = LAPACKtest.testTridiagonality(D, {
                    Did: 'D',
                });
                expect(offDiagLambda.norm!).toBeLessThan(EXPECT_TOL);
                /* 2) V must be unitary: Vᴴ V = I */
                const VH = MathOperation.ctranspose(V) as MultiArray;
                const VHV = MathOperation.mtimes(VH, V) as MultiArray;
                const I = LAPACKtest.array_to_multiarray(LAPACK.eye([V!.dimension[0], V!.dimension[0]]));
                const unitaryError = MathOperation.minus(VHV, I) as MultiArray;
                const unitaryNorm = LAPACKtest.frobenius_norm(unitaryError);
                expect(unitaryNorm).toBeLessThan(EXPECT_TOL);
                /* 3) Spectral reconstruction: A = V Λ Vᴴ */
                const VL = MathOperation.mtimes(V, LAPACKtest.array_to_multiarray(D)) as MultiArray;
                const VLVH = MathOperation.mtimes(VL, VH) as MultiArray;
                const reconError = MathOperation.minus(A0, VLVH) as MultiArray;
                const reconNorm = LAPACKtest.frobenius_norm(reconError);
                expect(reconNorm).toBeLessThan(EXPECT_TOL);
            });
        });

        describe('LU factorization and linear solve', () => {
            it('getf2 — unblocked LU panel factorization satisfies P·A = L·U', () => {
                interpreter.Execute('clear');
                /* Test matrix (general complex matrix) */
                interpreter.Execute(`A = ${matrixSample['complex_general_3x3_01']}`);
                const A0 = interpreter.Execute('A').list[0] as MultiArray;
                /* Working copy (modified in-place by getf2) */
                const A1 = MultiArray.copy(A0);
                const n = A0.dimension[0];
                const piv = new Array(n).fill(0);
                /* Run unblocked LU (full panel) */
                LAPACK.getf2(MultiArrayStorage.matrix(A1) as MatrixRef<ComplexType>, 0, n, piv);
                /* Build L and U explicitly from A1 */
                const L = new MultiArray([n, n], Complex.zero());
                const U = new MultiArray([n, n], Complex.zero());
                for (let i = 0; i < n; i++) {
                    for (let j = 0; j < n; j++) {
                        if (i > j) {
                            L.array[MultiArrayStorage.rowColumnIndex(L.dimension, i, j)] = A1.array[MultiArrayStorage.rowColumnIndex(A1.dimension, i, j)]; // multipliers
                            U.array[MultiArrayStorage.rowColumnIndex(U.dimension, i, j)] = Complex.zero();
                        } else if (i === j) {
                            L.array[MultiArrayStorage.rowColumnIndex(L.dimension, i, j)] = Complex.one(); // unit diagonal
                            U.array[MultiArrayStorage.rowColumnIndex(U.dimension, i, j)] = A1.array[MultiArrayStorage.rowColumnIndex(A1.dimension, i, j)];
                        } else {
                            L.array[MultiArrayStorage.rowColumnIndex(L.dimension, i, j)] = Complex.zero();
                            U.array[MultiArrayStorage.rowColumnIndex(U.dimension, i, j)] = A1.array[MultiArrayStorage.rowColumnIndex(A1.dimension, i, j)];
                        }
                    }
                }
                /* Apply row permutations to A (PA) */
                const PA = MultiArray.copy(A0);
                for (let i = 0; i < n; i++) {
                    const pi = piv[i];
                    if (pi !== i) {
                        const tmp = presentationRows(PA)[i];
                        MultiArrayStorage.writeRow(PA, i, presentationRows(PA)[pi]);
                        MultiArrayStorage.writeRow(PA, pi, tmp);
                    }
                }
                /* Check reconstruction: P·A = L·U */
                const LUrec = MathOperation.mtimes(L, U) as MultiArray;
                const reconError = MathOperation.minus(PA, LUrec) as MultiArray;
                const reconNorm = LAPACKtest.frobenius_norm(reconError);
                expect(reconNorm).toBeLessThan(EXPECT_TOL);
            });

            it('getrf — LU factorization with partial pivoting satisfies P·A = L·U', () => {
                interpreter.Execute('clear');
                /* Test matrix (general complex matrix) */
                interpreter.Execute(`A = ${matrixSample['complex_general_3x3_01']}`);
                const A0 = interpreter.Execute('A').list[0] as MultiArray;
                /* Working copy (will be overwritten by getrf) */
                const A1 = MultiArray.copy(A0);
                /* LU factorization */
                const { LU, piv } = LAPACK.getrf(MultiArrayStorage.matrix(A1) as MatrixRef<ComplexType>);
                const n = A0.dimension[0];
                /* Build L and U explicitly from LU */
                const L = new MultiArray([n, n], Complex.zero());
                const U = new MultiArray([n, n], Complex.zero());
                for (let i = 0; i < n; i++) {
                    for (let j = 0; j < n; j++) {
                        if (i > j) {
                            L.array[MultiArrayStorage.rowColumnIndex(L.dimension, i, j)] = LU.data[LU.offset + i + j * LU.leadingDimension];
                            U.array[MultiArrayStorage.rowColumnIndex(U.dimension, i, j)] = Complex.zero();
                        } else if (i === j) {
                            L.array[MultiArrayStorage.rowColumnIndex(L.dimension, i, j)] = Complex.one();
                            U.array[MultiArrayStorage.rowColumnIndex(U.dimension, i, j)] = LU.data[LU.offset + i + j * LU.leadingDimension];
                        } else {
                            L.array[MultiArrayStorage.rowColumnIndex(L.dimension, i, j)] = Complex.zero();
                            U.array[MultiArrayStorage.rowColumnIndex(U.dimension, i, j)] = LU.data[LU.offset + i + j * LU.leadingDimension];
                        }
                    }
                }
                /* Apply row permutations to A (PA) */
                const PA = MultiArray.copy(A0);
                for (let k = 0; k < piv.length; k++) {
                    const pk = piv[k];
                    if (pk !== k) {
                        const tmp = presentationRows(PA)[k];
                        MultiArrayStorage.writeRow(PA, k, presentationRows(PA)[pk]);
                        MultiArrayStorage.writeRow(PA, pk, tmp);
                    }
                }
                /* Check reconstruction: P·A = L·U */
                const LUrec = MathOperation.mtimes(L, U) as MultiArray;
                const reconError = MathOperation.minus(PA, LUrec) as MultiArray;
                const reconNorm = LAPACKtest.frobenius_norm(reconError);
                expect(reconNorm).toBeLessThan(EXPECT_TOL);
            });

            it('getrs — solves A·X = B using LU factorization with partial pivoting', () => {
                interpreter.Execute('clear');
                /* Hermitian-like but not triangular; pivoting will occur */
                interpreter.Execute(`A = ${matrixSample['complex_general_3x3_02']}`);
                interpreter.Execute(`B = ${matrixSample['complex_general_3x2_01']}`);
                const A0 = interpreter.Execute('A').list[0] as MultiArray;
                const B0 = interpreter.Execute('B').list[0] as MultiArray;
                /* Copies (safety) */
                const A = MultiArray.copy(A0);
                const B = MultiArray.copy(B0);
                /* LU factorization */
                const { LU, piv, info } = LAPACK.getrf(MultiArrayStorage.matrix(A) as MatrixRef<ComplexType>);
                expect(info).toBe(0);
                /* Solve system */
                const X = LAPACK.getrs(LU, piv, MultiArrayStorage.matrix(B) as MatrixRef<ComplexType>);
                /* Residual: R = A0·X − B0 */
                const AX = new MultiArray([A0.dimension[0], MatrixStorage.row(X, 0).length]);
                BLAS.gemm(
                    Complex.one(),
                    MatrixStorage.submatrix(MultiArrayStorage.matrix(A0) as MatrixRef<ComplexType>, 0, 0, A0.dimension[0], A0.dimension[1]),
                    MatrixStorage.submatrix(X, 0, 0, A0.dimension[1], MatrixStorage.row(X, 0).length),
                    Complex.zero(),
                    MatrixStorage.submatrix(MultiArrayStorage.matrix(AX) as MatrixRef<ComplexType>, 0, 0, A0.dimension[0], MatrixStorage.row(X, 0).length),
                );
                const R = new MultiArray([B.dimension[0], B.dimension[1]]);
                MultiArrayStorage.assignMatrix(
                    R,
                    BLAS.axpy(Complex.neg(Complex.one()), MultiArrayStorage.matrix(B0) as MatrixRef<ComplexType>, MultiArrayStorage.matrix(AX) as MatrixRef<ComplexType>),
                );
                const normR = LAPACK.lange('F', R);
                const normB = LAPACK.lange('F', B0);
                /* Relative residual */
                const rel = Complex.realToNumber(Complex.rdiv(normR, normB));
                expect(rel).toBeLessThan(EXPECT_TOL);
            });

            it('gesv — solves A·X = B with small residual', () => {
                interpreter.Execute('clear');
                /* Coefficient matrix A (general complex matrix) */
                interpreter.Execute(`A = ${matrixSample['complex_general_3x3_01']}`);
                const A = interpreter.Execute('A').list[0] as MultiArray;
                /* Right-hand side B */
                interpreter.Execute(`B = ${matrixSample['complex_rhs_3x1_01']}`);
                const B = interpreter.Execute('B').list[0] as MultiArray;
                // /* Solve A X = B  (MATLAB-style backslash) */
                // const X = MathOperation.mldivide(A, B) as MultiArray;
                // ou, se preferir testar diretamente:
                const { X } = LAPACK.gesv(MultiArrayStorage.matrix(A) as MatrixRef<ComplexType>, MultiArrayStorage.matrix(B) as MatrixRef<ComplexType>);
                /* Residual: R = A*X - B */
                const Xmat = new MultiArray([X.rows, MatrixStorage.row(X, 0).length]);
                MultiArrayStorage.assignMatrix(Xmat, X);
                const AX = MathOperation.mtimes(A, Xmat) as MultiArray;
                const R = MathOperation.minus(AX, B) as MultiArray;
                /* Frobenius norm of residual */
                const resNorm = LAPACKtest.frobenius_norm(R);
                expect(resNorm).toBeLessThan(EXPECT_TOL);
            });

            it('gesv — produces the same solution as getrf + getrs (complex system)', () => {
                interpreter.Execute('clear');
                /* Coefficient matrix A (general complex matrix) */
                interpreter.Execute(`A = ${matrixSample['complex_general_3x3_01']}`);
                const A0 = interpreter.Execute('A').list[0] as MultiArray;
                /* Right-hand side B */
                interpreter.Execute(`B = ${matrixSample['complex_rhs_3x1_01']}`);
                const B0 = interpreter.Execute('B').list[0] as MultiArray;
                /* ---------- Solve using gesv ---------- */
                const X_gesv = LAPACK.gesv(
                    BLAS.copy(MultiArrayStorage.matrix(A0) as MatrixRef<ComplexType>) as MatrixRef<ComplexType>,
                    BLAS.copy(MultiArrayStorage.matrix(B0) as MatrixRef<ComplexType>) as MatrixRef<ComplexType>,
                );
                const Xmat_gesv = new MultiArray([X_gesv.X.rows, MatrixStorage.row(X_gesv.X, 0).length]);
                MultiArrayStorage.assignMatrix(Xmat_gesv, X_gesv.X);
                /* ---------- Solve using getrf + getrs ---------- */
                const A1 = MultiArray.copy(A0);
                const { LU, piv } = LAPACK.getrf(MultiArrayStorage.matrix(A1) as MatrixRef<ComplexType>);
                const X_getrs = LAPACK.getrs(LU, piv, BLAS.copy(MultiArrayStorage.matrix(B0) as MatrixRef<ComplexType>) as MatrixRef<ComplexType>);
                const Xmat_getrs = new MultiArray([X_getrs.rows, MatrixStorage.row(X_getrs, 0).length]);
                MultiArrayStorage.assignMatrix(Xmat_getrs, X_getrs);
                /* ---------- Compare solutions ---------- */
                const diff = MathOperation.minus(Xmat_gesv, Xmat_getrs) as MultiArray;
                const err = LAPACKtest.frobenius_norm(diff);
                expect(err).toBeLessThan(EXPECT_TOL);
            });

            it('gesv — matches inv(A) * B (conceptual linear solve equivalence)', () => {
                interpreter.Execute('clear');
                /* Coefficient matrix A (general complex matrix) */
                interpreter.Execute(`A = ${matrixSample['complex_general_3x3_01']}`);
                const A0 = interpreter.Execute('A').list[0] as MultiArray;
                /* Right-hand side B */
                interpreter.Execute(`B = ${matrixSample['complex_rhs_3x1_01']}`);
                const B0 = interpreter.Execute('B').list[0] as MultiArray;
                /* ---------- Solve using gesv ---------- */
                const X_gesv = LAPACK.gesv(
                    BLAS.copy(MultiArrayStorage.matrix(A0) as MatrixRef<ComplexType>) as MatrixRef<ComplexType>,
                    BLAS.copy(MultiArrayStorage.matrix(B0) as MatrixRef<ComplexType>) as MatrixRef<ComplexType>,
                );
                const Xmat_gesv = new MultiArray([X_gesv.X.rows, MatrixStorage.row(X_gesv.X, 0).length]);
                MultiArrayStorage.assignMatrix(Xmat_gesv, X_gesv.X);
                /* ---------- Solve using explicit inverse (conceptual test) ---------- */
                const Ainv = LinearAlgebra.inv(MultiArray.copy(A0));
                const X_inv = MathOperation.mtimes(Ainv, B0) as MultiArray;
                /* ---------- Compare solutions ---------- */
                const diff = MathOperation.minus(Xmat_gesv, X_inv) as MultiArray;
                const err = LAPACKtest.frobenius_norm(diff);
                expect(err).toBeLessThan(EXPECT_TOL);
            });

            it('gesv — solution matches inv(A) * B (conceptual consistency test - multiple right-hand sides)', () => {
                interpreter.Execute('clear');
                /* Coefficient matrix A */
                interpreter.Execute(`A = ${matrixSample['complex_hermitian_4x4_01']}`);
                /* RHS matrix B (4 x 2) */
                interpreter.Execute(`B = ${matrixSample['complex_general_4x2_01']}`);
                const A0 = interpreter.Execute('A').list[0] as MultiArray;
                const B0 = interpreter.Execute('B').list[0] as MultiArray;
                /* ---------- Solve using gesv ---------- */
                const X_gesv = LAPACK.gesv(
                    BLAS.copy(MultiArrayStorage.matrix(A0) as MatrixRef<ComplexType>) as MatrixRef<ComplexType>,
                    BLAS.copy(MultiArrayStorage.matrix(B0) as MatrixRef<ComplexType>) as MatrixRef<ComplexType>,
                );
                const Xmat_gesv = new MultiArray([X_gesv.X.rows, MatrixStorage.row(X_gesv.X, 0).length]);
                MultiArrayStorage.assignMatrix(Xmat_gesv, X_gesv.X);
                /* ---------- Solve using explicit inverse ---------- */
                const Ainv = LinearAlgebra.inv(A0) as MultiArray;
                const Xinv = MathOperation.mtimes(Ainv, B0) as MultiArray;
                /* ---------- Compare solutions ---------- */
                const diff = MathOperation.minus(Xmat_gesv, Xinv) as MultiArray;
                const diffNorm = LAPACKtest.frobenius_norm(diff);
                expect(diffNorm).toBeLessThan(EXPECT_TOL);
            });

            it('gesv — solves A·X = B correctly for multiple right-hand sides', () => {
                interpreter.Execute('clear');
                /* Coefficient matrix A */
                interpreter.Execute(`A = ${matrixSample['complex_hermitian_4x4_01']}`);
                /* Multiple RHS matrix B (4 x 2) */
                interpreter.Execute(`B = ${matrixSample['complex_general_4x2_01']}`);
                const A0 = interpreter.Execute('A').list[0] as MultiArray;
                const B0 = interpreter.Execute('B').list[0] as MultiArray;
                /* ---------- Solve using gesv ---------- */
                const X_gesv = LAPACK.gesv(
                    BLAS.copy(MultiArrayStorage.matrix(A0) as MatrixRef<ComplexType>) as MatrixRef<ComplexType>,
                    BLAS.copy(MultiArrayStorage.matrix(B0) as MatrixRef<ComplexType>) as MatrixRef<ComplexType>,
                );
                const Xmat_gesv = new MultiArray([X_gesv.X.rows, MatrixStorage.row(X_gesv.X, 0).length]);
                MultiArrayStorage.assignMatrix(Xmat_gesv, X_gesv.X);
                /* ---------- Residual test: || A*X − B ||_F ---------- */
                const AX = MathOperation.mtimes(A0, Xmat_gesv) as MultiArray;
                const R = MathOperation.minus(AX, B0) as MultiArray;
                const residual = LAPACKtest.frobenius_norm(R);
                expect(residual).toBeLessThan(EXPECT_TOL);
            });
        });

        describe('LAPACK.geqp2 — QR factorization with column pivoting', () => {
            it('geqp2 — real matrix — reconstructs A(:,jpvt) = Q*R', () => {
                const A = interpreter.Execute(`[ 1,  2,  3;
                                       4,  5,  6;
                                       7,  8, 10 ]`).list[0] as MultiArray;

                const A0 = MultiArray.copy(A);

                const { R: Afact, taus, jpvt } = LAPACK.geqp2(A);

                const Q = LAPACK.orgqr(Afact, taus);
                const R = extractR(Afact);

                const Aperm = new MultiArray(
                    A0.dimension,
                    presentationRows(A0).map((row) => jpvt.map((j) => row[j])),
                );

                const QR = MathOperation.mtimes(Q, R) as MultiArray;

                expectMatrixClose(QR, Aperm, EXPECT_TOL);
            });

            it('geqp2 — complex matrix — reconstructs A(:,jpvt) = Q*R', () => {
                const A = interpreter.Execute(`
            [ 1+2i,  2,      3;
              4,     5- i,   6;
              7,     8,   10+3i ]
        `).list[0] as MultiArray;

                const A0 = MultiArray.copy(A);

                const { R: Afact, taus, jpvt } = LAPACK.geqp2(A);

                const Q = LAPACK.orgqr(Afact, taus);
                const R = extractR(Afact);

                const Aperm = new MultiArray(
                    A0.dimension,
                    presentationRows(A0).map((row) => jpvt.map((j) => row[j])),
                );

                const QR = MathOperation.mtimes(Q, R) as MultiArray;

                expectMatrixClose(QR, Aperm, EXPECT_TOL);
            });

            it('geqp2 — R is upper triangular', () => {
                const A = interpreter.Execute(`
                [ 3,  1,  1;
                  0,  2,  1;
                  0,  0,  1 ]
            `).list[0] as MultiArray;

                const { R } = LAPACK.geqp2(A);

                for (let i = 1; i < R.dimension[0]; i++) {
                    for (let j = 0; j < i; j++) {
                        expect(Complex.realToNumber(Complex.abs(R.array[MultiArrayStorage.rowColumnIndex(R.dimension, i, j)] as ComplexType))).toBeLessThan(EXPECT_TOL);
                    }
                }
            });

            it('geqp2 — jpvt produces non-increasing column norms', () => {
                const A = interpreter.Execute(`
                [ 1,  100,  2;
                  1,  100,  2;
                  1,  100,  2 ]
            `).list[0] as MultiArray;

                const { jpvt } = LAPACK.geqp2(A);

                // Expect column 1 (norm largest) first
                expect(jpvt[0]).toBe(1);
            });
        });

        describe('LAPACK.gelq2', () => {
            it('gelq2 — real matrix — reconstructs A = L*Q', () => {
                const A = interpreter.Execute(`[ 1,  2,  3;
                                               4,  5,  6;
                                               7,  8, 10 ]`).list[0] as MultiArray;
                const A0 = MultiArray.copy(A);
                const { L, taus } = LAPACK.gelq2(A);
                // Build Q explicitly
                const n = L.dimension[1];
                const kMax = taus.length;
                // Q = I
                const Q = new MultiArray([n, n]);
                MultiArrayStorage.assignMatrix(Q, LAPACK.eye(n, n));
                // ORDEM REVERSA — ESSENCIAL
                for (let k = kMax - 1; k >= 0; k--) {
                    const tau = taus[k];
                    if (Complex.realIsZero(Complex.abs(tau))) continue;
                    const vlen = n - k;
                    const v: ComplexType[] = new Array(vlen);
                    v[0] = Complex.one();
                    for (let j = 1; j < vlen; j++) {
                        v[j] = L.array[MultiArrayStorage.rowColumnIndex(L.dimension, k, k + j)] as ComplexType;
                        // v[j] = Complex.rdiv(L.array[k][k + j] as ComplexType, tau);
                    }
                    LAPACK.larf('R', Q, v, tau, 0, k);
                }
                const Lmat = MultiArray.copy(L);
                LAPACK.tril_inplace(Lmat);
                const LQ = MathOperation.mtimes(Lmat, Q) as MultiArray;
                expectMatrixClose(LQ, A0, EXPECT_TOL);
            });

            it('gelq2 — complex matrix — reconstructs A = L*Q', () => {
                const A = interpreter.Execute(`[ 1+2i,  2,      3;
                                       4,     5- i,   6;
                                       7,     8,   10+3i ]`).list[0] as MultiArray;
                const A0 = MultiArray.copy(A);
                const { L, taus } = LAPACK.gelq2(A);
                const n = L.dimension[1];
                const kMax = taus.length;
                // Q = I
                const Q = new MultiArray([n, n]);
                MultiArrayStorage.assignMatrix(Q, LAPACK.eye(n, n));
                // ORDEM REVERSA — ESSENCIAL
                for (let k = kMax - 1; k >= 0; k--) {
                    const tau = taus[k];
                    if (Complex.realIsZero(Complex.abs(tau))) continue;
                    const vlen = n - k;
                    const v: ComplexType[] = new Array(vlen);
                    v[0] = Complex.one();
                    for (let j = 1; j < vlen; j++) {
                        v[j] = L.array[MultiArrayStorage.rowColumnIndex(L.dimension, k, k + j)] as ComplexType;
                        // v[j] = Complex.rdiv(L.array[k][k + j] as ComplexType, tau);
                    }
                    LAPACK.larf('R', Q, v, tau, 0, k);
                }
                const Lmat = MultiArray.copy(L);
                LAPACK.tril_inplace(Lmat);
                const LQ = MathOperation.mtimes(Lmat, Q) as MultiArray;
                expectMatrixClose(LQ, A0, EXPECT_TOL);
            });

            it('gelq2 — real matrix — reconstructs A = L*Q (using orglq)', () => {
                const A = interpreter.Execute(`[ 1,  2,  3;
                                               4,  5,  6;
                                               7,  8, 10 ]`).list[0] as MultiArray;
                const A0 = MultiArray.copy(A);
                const { L, taus } = LAPACK.gelq2(A);
                const Q = LAPACK.orglq(L, taus);
                const Lmat = MultiArray.copy(L);
                LAPACK.tril_inplace(Lmat);
                const LQ = MathOperation.mtimes(Lmat, Q) as MultiArray;
                expectMatrixClose(LQ, A0, EXPECT_TOL);
            });

            it('gelq2 — complex matrix — reconstructs A = L*Q (using orglq)', () => {
                const A = interpreter.Execute(`[ 1+2i,  2,      3;
                                               4,     5- i,   6;
                                               7,     8,   10+3i ]`).list[0] as MultiArray;
                const A0 = MultiArray.copy(A);
                const { L, taus } = LAPACK.gelq2(A);
                const Q = LAPACK.orglq(L, taus);
                const Lmat = MultiArray.copy(L);
                LAPACK.tril_inplace(Lmat);
                const LQ = MathOperation.mtimes(Lmat, Q) as MultiArray;
                expectMatrixClose(LQ, A0, EXPECT_TOL);
            });
        });

        describe('LAPACK.orglq', () => {
            it('orglq — reconstructs Q correctly (real matrix)', () => {
                const A = interpreter.Execute(`[ 1,  2,  3;
                                               4,  5,  6;
                                               7,  8, 10 ]`).list[0] as MultiArray;

                const A0 = MultiArray.copy(A);

                const { L, taus } = LAPACK.gelq2(A);

                // console.log('L (raw, after gelq2):');
                // console.log(MultiArray.unparse(L, interpreter));

                const Q = LAPACK.orglq(L, taus);

                // console.log('Q (from orglq):');
                // console.log(MultiArray.unparse(Q, interpreter));

                const Lmat = MultiArray.copy(L);
                LAPACK.tril_inplace(Lmat);

                // console.log('L (after tril_inplace):');
                // console.log(MultiArray.unparse(Lmat, interpreter));

                const LQ = MathOperation.mtimes(Lmat, Q) as MultiArray;

                // console.log('L*Q:');
                // console.log(MultiArray.unparse(LQ, interpreter));

                // console.log('A original:');
                // console.log(MultiArray.unparse(A0, interpreter));

                // console.log('L*Q - A:');
                // console.log(MultiArray.unparse(MathOperation.minus(LQ, A0) as MultiArray, interpreter));

                expectMatrixClose(LQ, A0, EXPECT_TOL);
            });

            it('orglq — reconstructs Q correctly (complex matrix)', () => {
                const A = interpreter.Execute(`
    [ 1+2i,  2,      3;
      4,      5- i,  6;
      7,      8,   10+3i ]
            `).list[0] as MultiArray;

                const A0 = MultiArray.copy(A);

                const { L, taus } = LAPACK.gelq2(A);

                console.log('L (raw, after gelq2):');
                console.log(MultiArray.unparse(L, interpreter));

                const Q = LAPACK.orglq(L, taus);

                console.log('Q (from orglq):');
                console.log(MultiArray.unparse(Q, interpreter));

                const Lmat = MultiArray.copy(L);
                LAPACK.tril_inplace(Lmat);

                console.log('L (after tril_inplace):');
                console.log(MultiArray.unparse(Lmat, interpreter));

                const LQ = MathOperation.mtimes(Lmat, Q) as MultiArray;

                console.log('L*Q:');
                console.log(MultiArray.unparse(LQ, interpreter));

                console.log('A original:');
                console.log(MultiArray.unparse(A0, interpreter));

                console.log('L*Q - A:');
                console.log(MultiArray.unparse(MathOperation.minus(LQ, A0) as MultiArray, interpreter));

                expectMatrixClose(LQ, A0, EXPECT_TOL);
            });

            it('orglq — Q is unitary', () => {
                const A = interpreter.Execute(`
    [ 1+2i,  2,      3;
      4,      5- i,  6;
      7,      8,   10+3i ]
            `).list[0] as MultiArray;

                const { L, taus } = LAPACK.gelq2(A);
                const Q = LAPACK.orglq(L, taus);

                // Q * Qᴴ ≈ I
                const QQt = MathOperation.mtimes(Q, MathOperation.ctranspose(Q) as MultiArray) as MultiArray;
                const I = MultiArray.copy(LAPACK.eye(Q.dimension[0], Q.dimension[1]));
                const err = LAPACKtest.frobenius_norm(MathOperation.minus(QQt, I) as MultiArray);

                expect(err).toBeLessThan(EXPECT_TOL);
            });

            it('orglq — reconstructs Q and unitary Q correctly', () => {
                const A = interpreter.Execute(`
    [ 1+2i,  2,      3;
      4,      5- i,  6;
      7,      8,   10+3i ]
            `).list[0] as MultiArray;

                const A0 = MultiArray.copy(A);

                const { L, taus } = LAPACK.gelq2(A);
                const Q = LAPACK.orglq(L, taus);

                const Lmat = MultiArray.copy(L);
                LAPACK.tril_inplace(Lmat);

                const LQ = MathOperation.mtimes(Lmat, Q) as MultiArray;
                expectMatrixClose(LQ, A0, EXPECT_TOL);

                const QQt = MathOperation.mtimes(Q, MathOperation.ctranspose(Q) as MultiArray) as MultiArray;
                const I = MultiArray.copy(LAPACK.eye(Q.dimension[0], Q.dimension[1]));
                const errUnitary = LAPACKtest.frobenius_norm(MathOperation.minus(QQt, I) as MultiArray);

                expect(errUnitary).toBeLessThan(EXPECT_TOL);
            });
        });

        describe('QR factorization', () => {
            it('geqr2 — unblocked QR factorization (complex, no pivoting)', () => {
                interpreter.Execute('clear');
                /* General complex matrix A (m > n) */
                interpreter.Execute(`A = [ 1+2i,  2-1i;
                  3+0i, -1+4i;
                  0+1i,  2+0i ]`);
                const A = interpreter.Execute('A').list[0] as MultiArray;
                /* QR factorization */
                const { R: Rraw, taus } = LAPACK.geqr2(A);
                /* Build explicit Q */
                const Q = LAPACK.orgqr(Rraw, taus);
                /* Extract upper triangular R */
                const R = MultiArray.copy(Rraw) as MultiArray;
                LAPACK.triu_inplace(R);
                /* Check reconstruction: A ≈ Q * R */
                // const QR = LAPACK.gemm(Q, R);
                const res = normalizedResidual(Q, R, A);
                expect(res).toBeLessThan(EXPECT_TOL);
                /* Check unitarity of Q: Qᴴ Q ≈ I */
                const Qh = LinearAlgebra.ctranspose(Q);
                const I = LinearAlgebra.eye(Complex.create(Q.dimension[1])) as MultiArray;
                const resQ = normalizedResidual(Qh, Q, I);
                expect(resQ).toBeLessThan(EXPECT_TOL);
            });

            it('orgqr — constructs explicit Q from Householder reflectors (complex)', () => {
                interpreter.Execute('clear');
                /* General complex matrix A (m > n) */
                interpreter.Execute(`A = [ 2+0i,  1-1i;
                                              1+2i,  3+0i;
                                              0+1i, -1+1i ]`);
                const A = interpreter.Execute('A').list[0] as MultiArray;
                /* QR factorization (fixture for orgqr) */
                const { R: Rraw, taus } = LAPACK.geqr2(A);
                /* Explicit Q reconstruction */
                const Q = LAPACK.orgqr(Rraw, taus);
                /* Extract upper triangular R */
                const R = MultiArray.copy(Rraw) as MultiArray;
                LAPACK.triu_inplace(R);
                /* Reconstruction test: A ≈ Q * R */
                const res = normalizedResidual(Q, R, A);
                expect(res).toBeLessThan(EXPECT_TOL);
                /* Unitarity test: Qᴴ * Q ≈ I */
                const Qh = LinearAlgebra.ctranspose(Q);
                const I = LinearAlgebra.eye(Complex.create(Q.dimension[1])) as MultiArray;
                const resQ = normalizedResidual(Qh, Q, I);
                expect(resQ).toBeLessThan(EXPECT_TOL);
            });

            it('geqp3 — QR factorization with column pivoting (complex)', () => {
                interpreter.Execute('clear');
                /* General complex matrix A (m > n, rank-revealing scenario) */
                interpreter.Execute(`A = [ 1+0i,  2+1i,  0+0i;
                                              0+1i,  1+0i,  1+1i;
                                              1+0i,  0+0i,  2+0i;
                                              0+0i,  1-1i,  1+0i ]`);
                const A = interpreter.Execute('A').list[0] as MultiArray;
                /* QR with column pivoting */
                const { R: Rraw, taus, jpvt } = LAPACK.geqp3(A);
                /* Explicit Q from reflectors */
                const Q = LAPACK.orgqr(Rraw, taus);
                /* Extract upper trapezoidal R */
                const R = MultiArray.copy(Rraw) as MultiArray;
                LAPACK.triu_inplace(R);
                /* Build permutation matrix P from jpvt */
                const n = A.dimension[1];
                const P = new MultiArray([n, n]);
                MultiArrayStorage.assignMatrix(P, LAPACK.zeros(n, n));
                for (let j = 0; j < n; j++) {
                    P.array[MultiArrayStorage.rowColumnIndex(P.dimension, jpvt[j], j)] = Complex.one();
                }
                MultiArray.setType(P);
                /* Compute A * P */
                const AP = MathOperation.mtimes(A, P) as MultiArray;
                /* Reconstruction test: A * P ≈ Q * R */
                const res = normalizedResidual(Q, R, AP);
                expect(res).toBeLessThan(EXPECT_TOL);
                /* Unitarity test: Qᴴ Q ≈ I */
                const Qh = LinearAlgebra.ctranspose(Q);
                const I = LinearAlgebra.eye(Complex.create(Q.dimension[1])) as MultiArray;
                const resQ = normalizedResidual(Qh, Q, I);
                expect(resQ).toBeLessThan(EXPECT_TOL);
            });

            it('lapmt_matrix — builds permutation matrix P from jpvt (LAPACK-style)', () => {
                interpreter.Execute('clear');
                /*
                 * jpvt[j] = row index where column j has its 1
                 * This encodes a permutation matrix P such that:
                 *   (A * P) permutes the columns of A
                 */
                const jpvt = [2, 0, 1];
                const P = LAPACK.lapmt_matrix(jpvt);
                /*
                 * Expected permutation matrix:
                 *
                 * jpvt = [2, 0, 1]
                 *
                 * Column 0 -> row 2
                 * Column 1 -> row 0
                 * Column 2 -> row 1
                 *
                 * P =
                 * [ 0 1 0
                 *   0 0 1
                 *   1 0 0 ]
                 */
                const expected = interpreter.Execute(`[ 0, 1, 0;
                               0, 0, 1;
                               1, 0, 0 ]`).list[0] as MultiArray;
                /* Compare P with expected */
                const res = normalizedResidual(LinearAlgebra.eye(Complex.create(P.dimension[0])) as MultiArray, P, expected);
                expect(res).toBeLessThan(EXPECT_TOL);
            });

            it('lapmt_apply — applies column permutation in-place', () => {
                interpreter.Execute('clear');
                /* Define a 3x4 test matrix A */
                interpreter.Execute(`A = [ 1+1i, 2+0i, 3-1i, 4+2i;
                  5+0i, 6+1i, 7+0i, 8-1i;
                  9-1i,10+0i,11+1i,12+0i ]`);
                /* Pivot vector: swap columns 0 and 2, 1 and 3 */
                const jpvt = [2, 3, 0, 1];
                /* Extract MultiArray */
                const A = interpreter.Execute('A').list[0] as MultiArray;
                /* Make a copy for reference */
                const Aref = MultiArray.copy(A) as MultiArray;
                /* Apply lapmt_apply */
                LAPACK.lapmt_apply(A, jpvt);
                /* Manual expected result (Aref(:, jpvt)) */
                const m = A.dimension[0];
                const n = A.dimension[1];
                const Aexpected = new MultiArray([m, n]);
                for (let j = 0; j < n; j++) {
                    const src = jpvt[j];
                    for (let i = 0; i < m; i++) {
                        Aexpected.array[MultiArrayStorage.rowColumnIndex(Aexpected.dimension, i, j)] = Aref.array[MultiArrayStorage.rowColumnIndex(Aref.dimension, i, src)];
                    }
                }
                MultiArray.setType(Aexpected);
                /* Check equality */
                for (let i = 0; i < m; i++) {
                    for (let j = 0; j < n; j++) {
                        expect(
                            Complex.realToNumber(
                                Complex.abs(
                                    Complex.sub(
                                        A.array[MultiArrayStorage.rowColumnIndex(A.dimension, i, j)] as ComplexType,
                                        Aexpected.array[MultiArrayStorage.rowColumnIndex(Aexpected.dimension, i, j)] as ComplexType,
                                    ),
                                ),
                            ),
                        ).toBeLessThan(EXPECT_TOL);
                    }
                }
            });

            it('geqp3 + lapmt_apply — full QR with column pivoting (complex)', () => {
                interpreter.Execute('clear');
                /* Define a 4x3 complex test matrix A */
                interpreter.Execute(`A = [ 1+0i, 2+1i, 3-1i;
                  4+1i, 5+0i, 6+2i;
                  7-1i, 8+0i, 9+1i;
                  0+1i, 1-1i, 2+0i ]`);
                const A = interpreter.Execute('A').list[0] as MultiArray;
                /* Step 1: compute QR factorization with pivoting */
                const { R: Rraw, taus, jpvt } = LAPACK.geqp3(A);
                /* Step 2: reconstruct Q explicitly */
                const m = A.dimension[0];
                const n = A.dimension[1];
                const kMax = Math.min(m, n);
                let Q = new MultiArray([m, m]);
                MultiArrayStorage.assignMatrix(Q, LAPACK.eye(m, m));
                for (let k = kMax - 1; k >= 0; k--) {
                    const vlen = m - k;
                    const v: ComplexType[] = [Complex.one()];
                    const tau = taus[k];
                    if (!Complex.realIsZero(Complex.abs(tau))) {
                        for (let i = 1; i < vlen; i++) {
                            v[i] = Complex.rdiv(Rraw.array[MultiArrayStorage.rowColumnIndex(Rraw.dimension, k + i, k)] as ComplexType, tau);
                        }
                    } else {
                        for (let i = 1; i < vlen; i++) v[i] = Complex.zero();
                    }
                    LAPACK.larf_left(Q, v, tau, k, 0);
                }
                MultiArray.setType(Q);
                /* Step 3: extract upper triangular R */
                const R = MultiArray.copy(Rraw) as MultiArray;
                LAPACK.triu_inplace(R);
                /* Step 4: apply column permutation P = lapmt_apply(A, jpvt) to R */
                const Rperm = MultiArray.copy(R) as MultiArray;
                LAPACK.lapmt_apply(Rperm, jpvt);
                /* Step 5: compute normalized residual: || Q*Rperm - A || / (||A||*||X||) */
                const res = normalizedResidual(Q, Rperm, A);
                expect(res).toBeLessThan(EXPECT_TOL);
                /* Step 6: check unitarity of Q: Qᴴ Q ≈ I */
                const Qh = LinearAlgebra.ctranspose(Q);
                const I = LinearAlgebra.eye(Complex.create(Q.dimension[1])) as MultiArray;
                const resQ = normalizedResidual(Qh, Q, I);
                expect(resQ).toBeLessThan(EXPECT_TOL);
            });

            it('geqp3 + lapmt_apply — end-to-end QR with column pivoting (complex, MATLAB-style)', () => {
                interpreter.Execute('clear');
                /* General complex matrix A (m > n) */
                interpreter.Execute(`A = [ 1+2i,  2-1i, 0+1i;
                                               3+0i, -1+4i, 1-1i;
                                               0+1i,  2+0i, 3+0i ]`);
                const A = interpreter.Execute('A').list[0] as MultiArray;
                /* QR factorization with column pivoting */
                const { R: Rraw, taus, jpvt } = LAPACK.geqp3(A);
                /* Build explicit Q */
                const Q = LAPACK.orgqr(Rraw, taus);
                /* Upper-triangular R */
                const R = MultiArray.copy(Rraw) as MultiArray;
                LAPACK.triu_inplace(R);
                /* Permutation matrix P */
                const P = LAPACK.lapmt_matrix(jpvt);
                /* Reconstruct A: Q*R*P */
                const QR = MathOperation.mtimes(Q, R);
                const QRfull = MathOperation.mtimes(QR, P) as MultiArray;
                /* Normalized residual: Q*R*P ≈ A */
                const res = normalizedResidual(QRfull, LinearAlgebra.eye(Complex.create(A.dimension[1])) as MultiArray, A);
                expect(res).toBeLessThan(EXPECT_TOL);
            });

            it('geqp3 + lapmt_apply — QR with column pivoting, multiple right-hand sides (nrhs > 1)', () => {
                interpreter.Execute('clear');
                /* General complex matrix A (3x3) */
                interpreter.Execute(`A = [ 1+2i,  2-1i, 0+1i;
                                               3+0i, -1+4i, 1-1i;
                                               0+1i,  2+0i, 3+0i ]`);
                /* Multiple RHS B (nrhs = 2) */
                interpreter.Execute(`B = [ 1+0i, 2-1i;
                                               0+1i, 1+0i;
                                               3+0i, -1+1i ]`);
                const A = interpreter.Execute('A').list[0] as MultiArray;
                const B = interpreter.Execute('B').list[0] as MultiArray;
                /* QR with column pivoting */
                const { R: Rraw, taus, jpvt } = LAPACK.geqp3(A);
                /* Explicit Q */
                const Q = LAPACK.orgqr(Rraw, taus);
                /* Upper triangular R */
                const R = MultiArray.copy(Rraw) as MultiArray;
                LAPACK.triu_inplace(R);
                /* Permutation matrix */
                const P = LAPACK.lapmt_matrix(jpvt);
                /* Solve via QR with pivoting */
                const Qh = LinearAlgebra.ctranspose(Q);
                const Bprime = MathOperation.mtimes(Qh, B) as MultiArray; // Qᴴ B
                const Y = solveUpperTriangular(R, Bprime); // R Y = Qᴴ B
                const Xcheck = MathOperation.mtimes(P, Y) as MultiArray; // X = P Y
                /* LAPACK-style normalized residual */
                const res = normalizedResidual(A, Xcheck, B);
                expect(res).toBeLessThan(EXPECT_TOL);
            });
        });

        describe('LAPACK.mldivide — Matrix left division (A \ B), LAPACK-style dispatcher', () => {
            it('mldivide — Hermitian positive definite matrix uses posv', () => {
                interpreter.Execute('clear');
                interpreter.Execute('A = [4, 1; 1, 3]');
                interpreter.Execute('B = [1; 2]');
                const A = interpreter.Execute('A').list[0] as MultiArray;
                const B = interpreter.Execute('B').list[0] as MultiArray;
                const { X, solver, info } = LAPACK.mldivide(A, B);
                expect(info).toBe(0);
                expect(solver).toBe('posv');
                // Expected solution: [1/11; 7/11]
                expectMatrixClose(MultiArrayStorage.matrix(X) as MatrixRef<ComplexType>, [[Complex.create(1 / 11, 0)], [Complex.create(7 / 11, 0)]]);
            });

            it('mldivide — Hermitian indefinite matrix uses sysv', () => {
                interpreter.Execute('clear');
                interpreter.Execute('A = [0, 1; 1, 0]');
                interpreter.Execute('B = [1; 2]');
                const A = interpreter.Execute('A').list[0] as MultiArray;
                const B = interpreter.Execute('B').list[0] as MultiArray;
                const { X, solver, info } = LAPACK.mldivide(A, B);
                expect(info).toBe(0);
                expect(solver).toBe('sysv');
                // Expected solution: [2; 1]
                expectMatrixClose(MultiArrayStorage.matrix(X) as MatrixRef<ComplexType>, [[Complex.create(2, 0)], [Complex.create(1, 0)]]);
            });

            it('mldivide — general matrix uses gesv', () => {
                interpreter.Execute('clear');
                interpreter.Execute('A = [1, 2; 3, 4]');
                interpreter.Execute('B = [5; 11]');
                const A = interpreter.Execute('A').list[0] as MultiArray;
                const B = interpreter.Execute('B').list[0] as MultiArray;
                const { X, solver, info } = LAPACK.mldivide(A, B);
                expect(info).toBe(0);
                expect(solver).toBe('gesv');
                // Expected solution: [1; 2]
                expectMatrixClose(MultiArrayStorage.matrix(X) as MatrixRef<ComplexType>, [[Complex.create(1, 0)], [Complex.create(2, 0)]]);
            });

            it('mldivide — complex Hermitian positive definite matrix uses posv', () => {
                interpreter.Execute('clear');
                interpreter.Execute('A = [ 4, 1+i; 1-i, 3 ]');
                interpreter.Execute('B = [ 1+i; 2 ]');
                const A = interpreter.Execute('A').list[0] as MultiArray;
                const B = interpreter.Execute('B').list[0] as MultiArray;
                const { X, solver, info } = LAPACK.mldivide(A, B);
                expect(info).toBe(0);
                expect(solver).toBe('posv');
                const res = normalizedResidual(A, X, B);
                expect(res).toBeLessThan(EXPECT_TOL);
            });

            it('mldivide — complex Hermitian indefinite matrix uses sysv', () => {
                interpreter.Execute('clear');
                interpreter.Execute('A = [ 0, 1+i; 1-i, 0 ]');
                interpreter.Execute('B = [ 1; i ]');
                const A = interpreter.Execute('A').list[0] as MultiArray;
                const B = interpreter.Execute('B').list[0] as MultiArray;
                const { X, solver, info } = LAPACK.mldivide(A, B);
                expect(info).toBe(0);
                expect(solver).toBe('sysv');
                const res = normalizedResidual(A, X, B);
                expect(res).toBeLessThan(EXPECT_TOL);
            });

            it('mldivide — general complex matrix uses gesv', () => {
                interpreter.Execute('clear');
                interpreter.Execute('A = [ 1+i, 2; 3, 4-i ]');
                interpreter.Execute('B = [ 5; 6+i ]');
                const A = interpreter.Execute('A').list[0] as MultiArray;
                const B = interpreter.Execute('B').list[0] as MultiArray;
                const { X, solver, info } = LAPACK.mldivide(A, B);
                expect(info).toBe(0);
                expect(solver).toBe('gesv');
                const res = normalizedResidual(A, X, B);
                expect(res).toBeLessThan(EXPECT_TOL);
            });

            it('mldivide — solves A \\ B with multiple right-hand sides (nrhs > 1)', () => {
                interpreter.Execute('clear');
                /* General complex matrix A (3x3) */
                interpreter.Execute(`A = ${matrixSample['complex_general_3x3_03']}`);
                /* Multiple RHS (nrhs = 2) */
                interpreter.Execute(`B = ${matrixSample['complex_general_3x2_02']}`);
                const A = interpreter.Execute('A').list[0] as MultiArray;
                const B = interpreter.Execute('B').list[0] as MultiArray;
                /* Solve A X = B */
                const { X, info, solver } = LAPACK.mldivide(A, B);
                expect(info).toBe(0);
                expect(['gesv', 'posv', 'sysv']).toContain(solver);
                /* Normalized LAPACK-style residual */
                const res = normalizedResidual(A, X, B);
                expect(res).toBeLessThan(EXPECT_TOL);
            });

            it('mldivide — Hermitian positive definite matrix with multiple RHS (nrhs > 1, posv)', () => {
                interpreter.Execute('clear');
                /* Hermitian positive definite matrix A (3x3). Constructed to be strictly HPD */
                interpreter.Execute(`A = [  4+0i,  1-1i,  0+0i;
                   1+1i,  5+0i,  1-1i;
                   0+0i,  1+1i,  3+0i ]`);
                /* Multiple RHS (nrhs = 2) */
                interpreter.Execute(`B = [  1+0i,  2+0i;
                   0+1i,  1-1i;
                   3+0i, -1+0i ]`);
                const A = interpreter.Execute('A').list[0] as MultiArray;
                const B = interpreter.Execute('B').list[0] as MultiArray;
                /* Solve A X = B */
                const { X, info, solver } = LAPACK.mldivide(A, B);
                expect(info).toBe(0);
                expect(solver).toBe('posv');
                /* LAPACK-style normalized residual */
                const res = normalizedResidual(A, X, B);
                expect(res).toBeLessThan(EXPECT_TOL);
            });
        });

        describe('LAPACK.potrf — Cholesky factorization', () => {
            it('potrf — lower 3x3 real positive-definite', () => {
                const A = interpreter.Execute('[4,1,1; 1,3,0; 1,0,2]').list[0] as MultiArray;
                const L = LAPACK.potrf(A, { uplo: 'lower' });
                // Check reconstruction: L*L^T = A
                const Arec = MathOperation.mtimes(L, MathOperation.transpose(L) as MultiArray) as MultiArray;
                expectMatrixClose(Arec, A);
            });

            it('potrf — upper 3x3 real positive-definite', () => {
                const A = interpreter.Execute('[4,1,1; 1,3,0; 1,0,2]').list[0] as MultiArray;
                const U = LAPACK.potrf(A, { uplo: 'upper' });
                // Check reconstruction: U^T*U = A
                const Arec = MathOperation.mtimes(MathOperation.transpose(U) as MultiArray, U) as MultiArray;
                expectMatrixClose(Arec, A);
            });

            it('potrf — lower 3x3 complex Hermitian positive-definite', () => {
                const A = interpreter.Execute('[4,1+i,1-i; 1-i,5,2+i; 1+i,2-i,6]').list[0] as MultiArray;
                const L = LAPACK.potrf(A, { uplo: 'lower' });
                // Check reconstruction: L*L^H = A
                const AH = LinearAlgebra.ctranspose(L) as MultiArray;
                const Arec = MathOperation.mtimes(L, AH) as MultiArray;
                expectMatrixClose(Arec, A);
            });

            it('potrf — upper 3x3 complex Hermitian positive-definite', () => {
                const A = interpreter.Execute('[4,1+i,1-i; 1-i,5,2+i; 1+i,2-i,6]').list[0] as MultiArray;
                const U = LAPACK.potrf(A, { uplo: 'upper' });
                // Check reconstruction: U^H*U = A
                const UH = LinearAlgebra.ctranspose(U) as MultiArray;
                const Arec = MathOperation.mtimes(UH, U) as MultiArray;
                expectMatrixClose(Arec, A);
            });

            it('potrf — lower 2x2 real positive-definite', () => {
                const A = interpreter.Execute('[2,1; 1,2]').list[0] as MultiArray;
                const L = LAPACK.potrf(A, { uplo: 'lower' });
                const Arec = MathOperation.mtimes(L, MathOperation.transpose(L) as MultiArray) as MultiArray;
                expectMatrixClose(Arec, A);
            });

            it('potrf — upper 2x2 real positive-definite', () => {
                const A = interpreter.Execute('[2,1; 1,2]').list[0] as MultiArray;
                const U = LAPACK.potrf(A, { uplo: 'upper' });
                const Arec = MathOperation.mtimes(MathOperation.transpose(U) as MultiArray, U) as MultiArray;
                expectMatrixClose(Arec, A);
            });

            it('potrf — fails on non-positive-definite matrix', () => {
                const A = interpreter.Execute('[1,2;2,1]').list[0] as MultiArray;
                expect(() => LAPACK.potrf(A, { uplo: 'lower' })).toThrow();
            });
        });

        describe('LAPACK.potrf — extended Cholesky tests', () => {
            it('potrf — lower 4x4 real positive-definite', () => {
                const A = interpreter.Execute('[6,2,1,1;2,5,2,1;1,2,5,2;1,1,2,4]').list[0] as MultiArray;
                const L = LAPACK.potrf(A, { uplo: 'lower' });
                const Arec = MathOperation.mtimes(L, MathOperation.transpose(L) as MultiArray) as MultiArray;
                expectMatrixClose(Arec, A);
            });

            it('potrf — upper 4x4 real positive-definite', () => {
                const A = interpreter.Execute('[6,2,1,1;2,5,2,1;1,2,5,2;1,1,2,4]').list[0] as MultiArray;
                const U = LAPACK.potrf(A, { uplo: 'upper' });
                const Arec = MathOperation.mtimes(MathOperation.transpose(U) as MultiArray, U) as MultiArray;
                expectMatrixClose(Arec, A);
            });

            it('potrf — lower 4x4 complex Hermitian positive-definite', () => {
                const A = interpreter.Execute('[6,1+i,2-i,1;1-i,5,1+i,1-i;2+i,1-i,7,1+i;1,1+i,1-i,5]').list[0] as MultiArray;
                const L = LAPACK.potrf(A, { uplo: 'lower' });
                const AH = LinearAlgebra.ctranspose(L) as MultiArray;
                const Arec = MathOperation.mtimes(L, AH) as MultiArray;
                expectMatrixClose(Arec, A);
            });

            it('potrf — upper 4x4 complex Hermitian positive-definite', () => {
                const A = interpreter.Execute('[6,1+i,2-i,1;1-i,5,1+i,1-i;2+i,1-i,7,1+i;1,1+i,1-i,5]').list[0] as MultiArray;
                const U = LAPACK.potrf(A, { uplo: 'upper' });
                const UH = LinearAlgebra.ctranspose(U) as MultiArray;
                const Arec = MathOperation.mtimes(UH, U) as MultiArray;
                expectMatrixClose(Arec, A);
            });

            it('potrf — lower 5x5 almost-diagonal positive-definite', () => {
                const A = interpreter.Execute('[10,1e-8,0,0,0;1e-8,8,1e-8,0,0;0,1e-8,6,1e-8,0;0,0,1e-8,4,1e-8;0,0,0,1e-8,2]').list[0] as MultiArray;
                const L = LAPACK.potrf(A, { uplo: 'lower' });
                const Arec = MathOperation.mtimes(L, MathOperation.transpose(L) as MultiArray) as MultiArray;
                expectMatrixClose(Arec, A, EXPECT_TOL); // tolerância maior para números pequenos
            });

            it('potrf — upper 5x5 almost-diagonal positive-definite', () => {
                const A = interpreter.Execute('[10,1e-8,0,0,0;1e-8,8,1e-8,0,0;0,1e-8,6,1e-8,0;0,0,1e-8,4,1e-8;0,0,0,1e-8,2]').list[0] as MultiArray;
                const U = LAPACK.potrf(A, { uplo: 'upper' });
                const Arec = MathOperation.mtimes(MathOperation.transpose(U) as MultiArray, U) as MultiArray;
                expectMatrixClose(Arec, A, EXPECT_TOL);
            });

            it('potrf — fails on 4x4 symmetric but non-positive-definite', () => {
                const A = interpreter.Execute('[1,2,3,4;2,0,1,1;3,1,0,2;4,1,2,0]').list[0] as MultiArray;
                expect(() => LAPACK.potrf(A, { uplo: 'lower' })).toThrow();
            });

            it('potrf — fails on 5x5 complex Hermitian not positive-definite', () => {
                const A = interpreter.Execute('[0,1+i,0,0,0;1-i,0,1,0,0;0,1,0,1-i,0;0,0,1+i,0,1;0,0,0,1,0]').list[0] as MultiArray;
                expect(() => LAPACK.potrf(A, { uplo: 'upper' })).toThrow();
            });
        });

        describe('LAPACK.larfg and LAPACK.larf', () => {
            // Helper to build Householder matrix
            const buildH = (v: ComplexType[], tau: ComplexType) => {
                const n = v.length;
                const I = MultiArray.copy(LAPACK.eye(n, n));
                const H = MultiArray.copy(I);
                for (let i = 0; i < n; i++) {
                    for (let j = 0; j < n; j++) {
                        const vvH = Complex.mul(v[i], Complex.conj(v[j]));
                        H.array[MultiArrayStorage.rowColumnIndex(H.dimension, i, j)] = Complex.sub(
                            H.array[MultiArrayStorage.rowColumnIndex(H.dimension, i, j)] as ComplexType,
                            Complex.mul(tau, vvH),
                        );
                    }
                }
                return H;
            };

            describe('LAPACK.larfg', () => {
                it("larfg('L') — sigma = 0 yields tau = 0 (implicit identity reflector) (real)", () => {
                    const X = interpreter.Execute('[5 0 0; 0 3 0; 0 0 2]').list[0] as MultiArray;
                    const { v, tau, alpha } = LAPACK.larfg('L', X, 3, 2);
                    expect(Complex.realIsZero(tau)).toBe(true);
                    expect(v.length).toEqual(1);
                    expect(Complex.toBoolean(Complex.eq(v[0], Complex.one()))).toBe(true);
                    expectComplexCloseTo(alpha, X.array[MultiArrayStorage.rowColumnIndex(X.dimension, 2, 2)] as ComplexType);
                });

                it("larfg('R') — sigma = 0 yields tau = 0 (implicit identity reflector) (real)", () => {
                    const X = interpreter.Execute('[5 0 0; 0 3 0; 0 0 2]').list[0] as MultiArray;
                    const { v, tau, alpha } = LAPACK.larfg('R', X, 3, 2);
                    expect(Complex.realIsZero(tau)).toBe(true);
                    expect(v.length).toEqual(1);
                    expect(Complex.toBoolean(Complex.eq(v[0], Complex.one()))).toBe(true);
                    expectComplexCloseTo(alpha, X.array[MultiArrayStorage.rowColumnIndex(X.dimension, 2, 2)] as ComplexType);
                });

                it("larfg('L') — sigma = 0 yields tau = 0 (implicit identity reflector) (complex)", () => {
                    const X = interpreter.Execute('[5+2i; 0; 0]').list[0] as MultiArray;
                    const { v, tau, alpha } = LAPACK.larfg('L', X, 3, 0);
                    expect(Complex.realIsZero(tau)).toBe(true);
                    expect(v.length).toEqual(3);
                    expect(Complex.toBoolean(Complex.eq(v[0], Complex.one()))).toBe(true);
                    // alpha should be original x0
                    expectComplexCloseTo(alpha, X.array[MultiArrayStorage.rowColumnIndex(X.dimension, 0, 0)] as ComplexType);
                });

                it("larfg('R') — sigma = 0 yields tau = 0 (implicit identity reflector) (complex)", () => {
                    const X = interpreter.Execute('[5+2i, 0, 0]').list[0] as MultiArray;
                    const { v, tau, alpha } = LAPACK.larfg('R', X, 3, 0);
                    expect(Complex.realIsZero(tau)).toBe(true);
                    expect(v.length).toEqual(3);
                    expect(Complex.toBoolean(Complex.eq(v[0], Complex.one()))).toBe(true);
                    // alpha should be original x0
                    expectComplexCloseTo(alpha, X.array[MultiArrayStorage.rowColumnIndex(X.dimension, 0, 0)] as ComplexType);
                });

                it("larfg('L') — v[0] must be 1", () => {
                    const X = interpreter.Execute('[1+1i; 2-1i; -0.5+0.3i]').list[0] as MultiArray;
                    const { v } = LAPACK.larfg('L', X, 3, 0);
                    expectComplexCloseTo(v[0], Complex.one());
                });

                it("larfg('R') — v[0] must be 1", () => {
                    const X = interpreter.Execute('[1+1i, 2-1i, -0.5+0.3i]').list[0] as MultiArray;
                    const { v } = LAPACK.larfg('R', X, 3, 0);
                    expectComplexCloseTo(v[0], Complex.one());
                });

                it("larfg('L') — sigma must be real (complex input)", () => {
                    const X = interpreter.Execute('[1+1i; 2-1i; -0.5+0.3i]').list[0] as MultiArray;
                    const { v } = LAPACK.larfg('L', X, 3, 0);
                    // recompute sigma from v (excluding v[0])
                    let sigma = Complex.zero();
                    for (let i = 1; i < v.length; i++) {
                        Complex.mulAndSumTo(sigma, Complex.abs(v[i]), Complex.abs(v[i]));
                    }
                    expect(Number.isFinite(Complex.realToNumber(sigma))).toBe(true);
                    expect(Complex.imagToNumber(sigma)).toBeLessThanOrEqual(EXPECT_TOL);
                });

                it("larfg('R') — sigma must be real (complex input)", () => {
                    const X = interpreter.Execute('[1+1i, 2-1i, -0.5+0.3i]').list[0] as MultiArray;
                    const { v } = LAPACK.larfg('R', X, 3, 0);
                    // recompute sigma from v (excluding v[0])
                    let sigma = Complex.zero();
                    for (let j = 1; j < v.length; j++) {
                        Complex.mulAndSumTo(sigma, Complex.abs(v[j]), Complex.abs(v[j]));
                    }
                    expect(Number.isFinite(Complex.realToNumber(sigma))).toBe(true);
                    expect(Complex.imagToNumber(sigma)).toBeLessThanOrEqual(EXPECT_TOL);
                });

                it("larfg('L') — v is colinear with (x − α e₁) (complex)", () => {
                    const X = interpreter.Execute('[1+1i; 2-1i; -0.5+0.3i]').list[0] as MultiArray;
                    const m = 3;
                    const { v, alpha } = LAPACK.larfg('L', X, m, 0);
                    // w = x - alpha*e1
                    const w: ComplexType[] = [];
                    for (let i = 0; i < m; i++) {
                        const xi = X.array[MultiArrayStorage.rowColumnIndex(X.dimension, i, 0)] as ComplexType;
                        w[i] = i === 0 ? Complex.sub(xi, alpha) : xi;
                    }
                    // Check v[i] / w[i] is constant for all i>0
                    const ratio = Complex.rdiv(w[1], v[1]);
                    for (let i = 1; i < m; i++) {
                        const ri = Complex.rdiv(w[i], v[i]);
                        expectComplexCloseTo(ri, ratio, EXPECT_TOL);
                    }
                });

                it("larfg('R') — v is colinear with (x − α e₁) (complex)", () => {
                    const X = interpreter.Execute('[1+1i, 2-1i, -0.5+0.3i]').list[0] as MultiArray;
                    const n = 3;
                    const { v, alpha } = LAPACK.larfg('R', X, n, 0);
                    // w = x - alpha*e1
                    const w: ComplexType[] = [];
                    for (let j = 0; j < n; j++) {
                        const xj = X.array[MultiArrayStorage.rowColumnIndex(X.dimension, 0, j)] as ComplexType;
                        w[j] = j === 0 ? Complex.sub(xj, alpha) : xj;
                    }
                    // Check v[j] / w[j] is constant for all j>0
                    const ratio = Complex.rdiv(w[1], v[1]);
                    for (let j = 1; j < n; j++) {
                        const rj = Complex.rdiv(w[j], v[j]);
                        expectComplexCloseTo(rj, ratio, EXPECT_TOL);
                    }
                });

                it("larfg('L') — H * x annihilates trailing components (complex)", () => {
                    const X = interpreter.Execute('[1+1i; 2-1i; -0.5+0.3i]').list[0] as MultiArray;
                    const m = 3;
                    const { v, tau, alpha } = LAPACK.larfg('L', X, m, 0);
                    // v as COLUMN vector
                    const vCol = MultiArray.toColumnVector(v);
                    const vH = LinearAlgebra.ctranspose(vCol);
                    // Build H = I - tau * v * vᴴ   (LEFT reflector)
                    const I = MultiArray.copy(LAPACK.eye(m, m));
                    const H = MultiArray.copy(I);
                    const vvH = MathOperation.mtimes(vCol, vH) as MultiArray;
                    for (let i = 0; i < m; i++) {
                        for (let j = 0; j < m; j++) {
                            H.array[MultiArrayStorage.rowColumnIndex(H.dimension, i, j)] = Complex.sub(
                                H.array[MultiArrayStorage.rowColumnIndex(H.dimension, i, j)] as ComplexType,
                                Complex.mul(tau, vvH.array[MultiArrayStorage.rowColumnIndex(vvH.dimension, i, j)] as ComplexType),
                            );
                        }
                    }
                    // y = H * x
                    const y = MathOperation.mtimes(H, X) as MultiArray;
                    // y[0] ≈ alpha
                    expectComplexCloseTo(y.array[MultiArrayStorage.rowColumnIndex(y.dimension, 0, 0)] as ComplexType, alpha);
                    // y[i] ≈ 0 for i > 0
                    for (let i = 1; i < m; i++) {
                        expect(Complex.realToNumber(Complex.abs(y.array[MultiArrayStorage.rowColumnIndex(y.dimension, i, 0)] as ComplexType))).toBeLessThan(EXPECT_TOL);
                    }
                });

                it("larfg('R') — x * H annihilates trailing components (complex)", () => {
                    const X = interpreter.Execute('[1+1i, 2-1i, -0.5+0.3i]').list[0] as MultiArray;
                    const n = 3;
                    const { v, tau, alpha } = LAPACK.larfg('R', X, n, 0);
                    // v as ROW vector
                    const vRow = MultiArray.toRowVector(v);
                    const vH = LinearAlgebra.ctranspose(vRow);
                    // Build H = I - tau * vᴴ * v   (RIGHT reflector)
                    const I = MultiArray.copy(LAPACK.eye(n, n));
                    const H = MultiArray.copy(I);
                    const vv = MathOperation.mtimes(vH, vRow) as MultiArray;
                    for (let i = 0; i < n; i++) {
                        for (let j = 0; j < n; j++) {
                            H.array[MultiArrayStorage.rowColumnIndex(H.dimension, i, j)] = Complex.sub(
                                H.array[MultiArrayStorage.rowColumnIndex(H.dimension, i, j)] as ComplexType,
                                Complex.mul(tau, vv.array[MultiArrayStorage.rowColumnIndex(vv.dimension, i, j)] as ComplexType),
                            );
                        }
                    }
                    // y = x * H
                    const y = MathOperation.mtimes(X, H) as MultiArray;
                    // y[0] ≈ alpha
                    expectComplexCloseTo(y.array[MultiArrayStorage.rowColumnIndex(y.dimension, 0, 0)] as ComplexType, alpha);
                    // y[j] ≈ 0 for j > 0
                    for (let j = 1; j < n; j++) {
                        expect(Complex.realToNumber(Complex.abs(y.array[MultiArrayStorage.rowColumnIndex(y.dimension, 0, j)] as ComplexType))).toBeLessThan(EXPECT_TOL);
                    }
                });

                it("larfg('L') — generated Householder matrix is unitary (complex)", () => {
                    const X = interpreter.Execute('[1+1i; 2-1i; -0.5+0.3i]').list[0] as MultiArray;
                    const m = 3;
                    const { v, tau } = LAPACK.larfg('L', X, m, 0);
                    // Build H = I - tau * v * vᴴ
                    const I = MultiArray.copy(LAPACK.eye(m, m));
                    const H = MultiArray.copy(I);
                    for (let i = 0; i < m; i++) {
                        for (let j = 0; j < m; j++) {
                            const vvH = Complex.mul(v[i], Complex.conj(v[j]));
                            H.array[MultiArrayStorage.rowColumnIndex(H.dimension, i, j)] = Complex.sub(
                                H.array[MultiArrayStorage.rowColumnIndex(H.dimension, i, j)] as ComplexType,
                                Complex.mul(tau, vvH),
                            );
                        }
                    }
                    const HhH = MathOperation.mtimes(LinearAlgebra.ctranspose(H), H) as MultiArray;
                    expectMatrixClose(HhH, I, EXPECT_TOL);
                });

                it("larfg('R') — generated Householder matrix is unitary (complex)", () => {
                    const X = interpreter.Execute('[1+1i, 2-1i, -0.5+0.3i]').list[0] as MultiArray;
                    const n = 3;
                    const { v, tau } = LAPACK.larfg('R', X, n, 0);
                    // Build H = I - tau * v * vᴴ
                    const I = MultiArray.copy(LAPACK.eye(n, n));
                    const H = MultiArray.copy(I);
                    for (let i = 0; i < n; i++) {
                        for (let j = 0; j < n; j++) {
                            const vvH = Complex.mul(v[i], Complex.conj(v[j]));
                            H.array[MultiArrayStorage.rowColumnIndex(H.dimension, i, j)] = Complex.sub(
                                H.array[MultiArrayStorage.rowColumnIndex(H.dimension, i, j)] as ComplexType,
                                Complex.mul(tau, vvH),
                            );
                        }
                    }
                    const HhH = MathOperation.mtimes(LinearAlgebra.ctranspose(H), H) as MultiArray;
                    expectMatrixClose(HhH, I, EXPECT_TOL);
                });

                it("larfg('L') — Householder reflector annihilates trailing components (complex, LAPACK contract)", () => {
                    // Original vector x (as a column)
                    const X = interpreter.Execute('[1+1i; 2-1i; -0.5+0.3i]').list[0] as MultiArray;
                    // Compute Householder data
                    const { v, tau, alpha } = LAPACK.larfg('L', X, 3, 0);
                    // Build H = I - tau * v * vᴴ
                    const H = buildH(v, tau);
                    // Apply H to x
                    const Hx = MathOperation.mtimes(H, X) as MultiArray;
                    // Expected result: [alpha, 0, 0]^T
                    const expected = new MultiArray([3, 1]);
                    expected.array[MultiArrayStorage.rowColumnIndex(expected.dimension, 0, 0)] = alpha;
                    expected.array[MultiArrayStorage.rowColumnIndex(expected.dimension, 1, 0)] = Complex.zero();
                    expected.array[MultiArrayStorage.rowColumnIndex(expected.dimension, 2, 0)] = Complex.zero();
                    expectMatrixClose(Hx, expected, EXPECT_TOL);
                });

                it("larfg('R') — Householder reflector annihilates trailing components (complex, LAPACK contract)", () => {
                    // Original vector x (as COLUMN, even for 'R')
                    const Xrow = interpreter.Execute('[1+1i, 2-1i, -0.5+0.3i]').list[0] as MultiArray;
                    // Convert row → column
                    const X = LinearAlgebra.transpose(Xrow) as MultiArray;
                    const { v, tau, alpha } = LAPACK.larfg('R', Xrow, 3, 0);
                    const H = buildH(v, tau);
                    // Apply H * x
                    const Hx = MathOperation.mtimes(H, X) as MultiArray;
                    const expected = new MultiArray([3, 1]);
                    expected.array[MultiArrayStorage.rowColumnIndex(expected.dimension, 0, 0)] = alpha;
                    expected.array[MultiArrayStorage.rowColumnIndex(expected.dimension, 1, 0)] = Complex.zero();
                    expected.array[MultiArrayStorage.rowColumnIndex(expected.dimension, 2, 0)] = Complex.zero();
                    expectMatrixClose(Hx, expected, EXPECT_TOL);
                });
            });

            describe('LAPACK.larf', () => {
                it("larf('L') — H * x annihilates trailing components (complex)", () => {
                    const X = interpreter.Execute('[1+1i; 2-1i; -0.5+0.3i]').list[0] as MultiArray;
                    const C = MultiArray.copy(X);
                    const { v, tau, alpha } = LAPACK.larfg('L', C, 3, 0);
                    LAPACK.larf('L', C, v, tau, 0, 0);
                    // x[0] ≈ alpha
                    expectComplexCloseTo(C.array[MultiArrayStorage.rowColumnIndex(C.dimension, 0, 0)] as ComplexType, alpha);
                    // x[i] ≈ 0 for i > 0
                    for (let i = 1; i < 3; i++) {
                        expect(Complex.realToNumber(Complex.abs(C.array[MultiArrayStorage.rowColumnIndex(C.dimension, i, 0)] as ComplexType))).toBeLessThan(EXPECT_TOL);
                    }
                });

                it("larf('R') — generated Householder matrix is unitary (complex)", () => {
                    const X = interpreter.Execute('[1+1i, 2-1i, -0.5+0.3i]').list[0] as MultiArray;
                    const { v, tau } = LAPACK.larfg('R', X, 3, 0);
                    const H = buildH(v, tau);
                    const HhH = MathOperation.mtimes(LinearAlgebra.ctranspose(H), H) as MultiArray;
                    const I = MultiArray.copy(LAPACK.eye(3, 3));
                    expectMatrixClose(HhH, I, EXPECT_TOL);
                });

                it("larf('R') — should return immediately if tau=0 (leaves matrix unchanged)", () => {
                    const A = interpreter.Execute('[1+2i, 3-1i; -2+i, 4]').list[0] as MultiArray;
                    const v = [Complex.one(), Complex.zero()];
                    const tau = Complex.zero();
                    const before = presentationRows(A).map((row) => row.slice());
                    LAPACK.larf('R', A, v, tau, 0, 0);
                    expect(presentationRows(A)).toEqual(before);
                });

                it("larf('R') — preserves Frobenius norm (complex)", () => {
                    const C = interpreter.Execute('[1+2i, 2-1i; 3+0.5i, -1+i]').list[0] as MultiArray;
                    const C0 = MultiArray.copy(C);
                    const { v, tau } = LAPACK.larfg('R', C, 2, 0);
                    LAPACK.larf('R', C, v, tau, 0, 0);
                    const n0 = LAPACKtest.frobenius_norm(C0);
                    const n1 = LAPACKtest.frobenius_norm(C);
                    expect(Math.abs(n0 - n1)).toBeLessThan(EXPECT_TOL);
                });

                it("larf('R') — diagnostic using valid Householder reflector (LAPACK-consistent)", () => {
                    const C = interpreter.Execute('[ 1+2i,  3- i; -2+ i,  0.5 ]').list[0] as MultiArray;
                    const C0 = MultiArray.copy(C);
                    // Generate a VALID Householder reflector v, tau
                    // v[0] = 1 is guaranteed by larfg('R')
                    const X = interpreter.Execute('[ 1, 0.3 - 0.4i ]').list[0] as MultiArray;
                    const { v, tau } = LAPACK.larfg('R', X, 2, 0);
                    // Apply larf('R') (this is what we are testing)
                    const C_larf = MultiArray.copy(C0);
                    LAPACK.larf('R', C_larf, v, tau, 0, 0);
                    // === Reference computation (exact LAPACK formula) ===
                    // C_ref = C0 - tau * (C0 * vᴴ) * v
                    // Step 1: w = tau * (C0 * vᴴ)
                    const w: ComplexType[] = new Array(2);
                    for (let i = 0; i < 2; i++) {
                        let acc = Complex.zero();
                        for (let j = 0; j < 2; j++) {
                            Complex.mulAndSumTo(acc, C0.array[MultiArrayStorage.rowColumnIndex(C0.dimension, i, j)] as ComplexType, Complex.conj(v[j]));
                        }
                        w[i] = Complex.mul(tau, acc);
                    }
                    // Step 2: C_ref = C0 - w * v
                    const C_ref = MultiArray.copy(C0);
                    for (let i = 0; i < 2; i++) {
                        for (let j = 0; j < 2; j++) {
                            C_ref.array[MultiArrayStorage.rowColumnIndex(C_ref.dimension, i, j)] = Complex.sub(
                                C_ref.array[MultiArrayStorage.rowColumnIndex(C_ref.dimension, i, j)] as ComplexType,
                                Complex.mul(w[i], v[j]),
                            );
                        }
                    }
                    // Compare results
                    const err = LAPACKtest.frobenius_norm(MathOperation.minus(C_larf, C_ref) as MultiArray);
                    expect(err).toBeLessThan(EXPECT_TOL);
                });
            });

            describe('Fast path parity across number, decimal, and non-ComplexNumber subclasses', () => {
                class SubComplexNumber extends ComplexNumber {}

                let previousEngine: typeof Complex.engine;

                beforeEach(() => {
                    previousEngine = Complex.engine;
                });

                afterEach(() => {
                    Complex.engine = previousEngine;
                });

                it.each(['number', 'decimal'] as const)('computes LU, Cholesky, QR, and Hermitian eigen decomposition accurately (%s)', (engine) => {
                    Complex.engine = engine;
                    const A = new MultiArray([4, 4], (r, c) => Complex.create((r === c ? 6 : 0) + (r - c) * 0.5, r === c ? 0 : (r - c) * 0.25));
                    const B = new MultiArray([4, 2], (r, c) => Complex.create(r + c, r - 2 * c));

                    // LU + getrs
                    const luWork = BLAS.copy(MultiArrayStorage.matrix(A) as MatrixRef<ComplexType>) as MatrixRef<ComplexType>;
                    const { LU, piv, info } = LAPACK.getrf(luWork);
                    expect(info).toBe(0);
                    const X = LAPACK.getrs(LU, piv, MultiArrayStorage.matrix(B) as MatrixRef<ComplexType>);
                    const XMat = new MultiArray([4, 2]);
                    MultiArrayStorage.assignMatrix(XMat, X);
                    MultiArray.setType(XMat);
                    expect(LAPACKtest.frobenius_norm(MathOperation.minus(LinearAlgebra.mul(A, XMat), B) as MultiArray)).toBeLessThan(1e-11);

                    // Direct verification of LAPACK.trsm_left_upper_block and LAPACK.gemm_blocked
                    const blk = MatrixStorage.create<ComplexType>(4, 4, (i, j) => (i > j && i < 2 ? Complex.zero() : Complex.create(i + j + 2, j === i ? 0 : i - j)));
                    const uBlock = MatrixStorage.submatrix(BLAS.copy(blk) as MatrixRef<ComplexType>, 0, 0, 2, 2);
                    const rhsBlock = MatrixStorage.submatrix(BLAS.copy(blk) as MatrixRef<ComplexType>, 0, 2, 2, 2);
                    LAPACK.trsm_left_upper_block(blk, 0, 2);
                    const solvedBlock = MatrixStorage.submatrix(blk, 0, 2, 2, 2);
                    const checkTrsm = MatrixStorage.create<ComplexType>(2, 2, () => Complex.zero());
                    BLAS.gemm(Complex.one(), uBlock, solvedBlock, Complex.zero(), checkTrsm);
                    expect(LAPACKtest.frobenius_norm(MathOperation.minus(LAPACKtest.array_to_multiarray(checkTrsm), LAPACKtest.array_to_multiarray(rhsBlock)) as MultiArray)).toBeLessThan(
                        1e-11,
                    );

                    const gMat = MatrixStorage.create<ComplexType>(4, 4, (i, j) => Complex.create(i + 2 * j + 1, j - i));
                    const gRef = BLAS.copy(gMat) as MatrixRef<ComplexType>;
                    LAPACK.gemm_blocked(gMat, 0, 2);
                    BLAS.gemm(
                        Complex.minusone(),
                        MatrixStorage.submatrix(gRef, 2, 0, 2, 2),
                        MatrixStorage.submatrix(gRef, 0, 2, 2, 2),
                        Complex.one(),
                        MatrixStorage.submatrix(gRef, 2, 2, 2, 2),
                    );
                    expect(
                        LAPACKtest.frobenius_norm(
                            MathOperation.minus(
                                LAPACKtest.array_to_multiarray(MatrixStorage.submatrix(gMat, 2, 2, 2, 2)),
                                LAPACKtest.array_to_multiarray(MatrixStorage.submatrix(gRef, 2, 2, 2, 2)),
                            ) as MultiArray,
                        ),
                    ).toBeLessThan(1e-11);

                    // Cholesky lower and upper on Hermitian positive-definite matrix
                    const H = LinearAlgebra.mul(LinearAlgebra.ctranspose(A) as MultiArray, A);
                    for (let i = 0; i < 4; i++) H.array[i + i * 4] = Complex.add(H.array[i + i * 4] as ComplexType, Complex.create(2, 0));
                    MultiArray.setType(H);
                    expect(LAPACK.is_positive_definite(MultiArrayStorage.matrix(H) as MatrixRef<ComplexType>)).toBe(true);
                    const L = LAPACK.potrf(H, { uplo: 'lower' });
                    expect(LAPACKtest.frobenius_norm(MathOperation.minus(LinearAlgebra.mul(L, LinearAlgebra.ctranspose(L) as MultiArray), H) as MultiArray)).toBeLessThan(1e-10);
                    const U = LAPACK.potrf(H, { uplo: 'upper' });
                    expect(LAPACKtest.frobenius_norm(MathOperation.minus(LinearAlgebra.mul(LinearAlgebra.ctranspose(U) as MultiArray, U), H) as MultiArray)).toBeLessThan(1e-10);

                    // QR factorization
                    const { R, taus } = LAPACK.geqr2(A);
                    const Q = LAPACK.orgqr(R, taus);
                    LAPACK.triu_inplace(R);
                    expect(LAPACKtest.frobenius_norm(MathOperation.minus(LinearAlgebra.mul(Q, R), A) as MultiArray)).toBeLessThan(1e-11);

                    // Hermitian eigen decomposition
                    const eig = LAPACK.eig_hermitian(H, true);
                    expect(LAPACKtest.frobenius_norm(MathOperation.minus(LinearAlgebra.mul(H, eig.V!), LinearAlgebra.mul(eig.V!, eig.D)) as MultiArray)).toBeLessThan(1e-9);
                });

                it('falls back cleanly for custom ComplexNumber subclasses across LAPACK and CoreFunctions reductions', () => {
                    Complex.engine = 'number';
                    const sub = (re: number, im = 0): ComplexType => new SubComplexNumber(re, im);

                    const A = MatrixStorage.create<ComplexType>(3, 3, (i, j) => sub((i === j ? 5 : 0) + i - j, i === j ? 0 : (i - j) * 0.5));
                    const B = MatrixStorage.create<ComplexType>(3, 2, (i, j) => sub(i + 1, j));
                    const { LU, piv, info } = LAPACK.getrf_blocked(A, 2);
                    expect(info).toBe(0);
                    const X = LAPACK.getrs(LU, piv, B);
                    expect(X.rows).toBe(3);

                    // CoreFunctions.sum & prod with real, complex, NaN, omitnan, -0, and subclass fallback
                    const t3d = new MultiArray([2, 3, 2], (r, c, p) => (r === 1 && c === 2 && p === 1 ? Complex.create(NaN, 0) : Complex.create(r + c * 2 + p, p === 2 ? -1 : 0)));
                    const sumInclude = CoreFunctions.sum(t3d, Complex.create(2), new CharString('includenan')) as MultiArray;
                    const sumOmit = CoreFunctions.sum(t3d, Complex.create(2), new CharString('omitnan')) as MultiArray;
                    expect(Number.isNaN(Complex.realToNumber(sumInclude.array[0] as ComplexType))).toBe(true);
                    expect(Complex.realToNumber(sumOmit.array[0] as ComplexType)).toBeCloseTo(12);
                    expect(Complex.imagToNumber(sumOmit.array[2] as ComplexType)).toBeCloseTo(-3);

                    const prodOmit = CoreFunctions.prod(t3d, Complex.create(2), new CharString('omitnan')) as MultiArray;
                    expect(Complex.realToNumber(prodOmit.array[0] as ComplexType)).toBeCloseTo(32);

                    const subArr = new MultiArray([2, 2]);
                    subArr.array = [sub(1, 1), sub(2, 0), sub(3, -1), sub(4, 2)];
                    MultiArray.setType(subArr);
                    const subSum = CoreFunctions.sum(subArr, Complex.create(1)) as MultiArray;
                    expect(Complex.realToNumber(subSum.array[0] as ComplexType)).toBeCloseTo(3);
                    expect(Complex.imagToNumber(subSum.array[0] as ComplexType)).toBeCloseTo(1);
                    expect(Complex.realToNumber(subSum.array[1] as ComplexType)).toBeCloseTo(7);
                    expect(Complex.imagToNumber(subSum.array[1] as ComplexType)).toBeCloseTo(1);
                });

                it('preserves NaN, non-finite her2_zhtrd_update, and -0 imaginary parity across LAPACK and CoreFunctions.prod', () => {
                    // is_positive_definite returns false on NaN in number, decimal, and subclass paths
                    for (const engine of ['number', 'decimal'] as const) {
                        Complex.engine = engine;
                        const nanMat = MatrixStorage.create<ComplexType>(1, 1, () => Complex.create(NaN, 0));
                        expect(LAPACK.is_positive_definite(nanMat)).toBe(false);
                    }
                    Complex.engine = 'number';
                    expect(LAPACK.is_positive_definite(MatrixStorage.create<ComplexType>(1, 1, () => new SubComplexNumber(NaN, 0)))).toBe(false);

                    // her2_zhtrd_update: real matrix + real reflector with non-finite tau preserves im=0 (REAL type)
                    const eyeFast = new MultiArray([2, 2], (r, c) => new ComplexNumber(r === c ? 1 : 0, 0));
                    const eyeRef = new MultiArray([2, 2], (r, c) => new SubComplexNumber(r === c ? 1 : 0, 0));
                    LAPACK.her2_zhtrd_update(eyeFast, [new ComplexNumber(1, 0), new ComplexNumber(0, 0)], new ComplexNumber(-Infinity, 0), 0, 0);
                    LAPACK.her2_zhtrd_update(eyeRef, [new SubComplexNumber(1, 0), new SubComplexNumber(0, 0)], new SubComplexNumber(-Infinity, 0), 0, 0);
                    for (let k = 0; k < 4; k++) {
                        const a = eyeFast.array[k] as ComplexNumber;
                        const b = eyeRef.array[k] as ComplexNumber;
                        expect(Object.is(a.re, b.re)).toBe(true);
                        expect(Object.is(a.im, b.im)).toBe(true);
                        expect(a.type).toBe(b.type);
                    }

                    // Signed-zero (-0) imaginary parity in trsm_left_upper_block, getrs, larf_left, larf('L')
                    const blkFast = MatrixStorage.create<ComplexType>(2, 3, (i, j) => (j < 2 ? new ComplexNumber(i <= j ? 2 : 0, 0) : new ComplexNumber(4, -0)));
                    const blkRef = MatrixStorage.create<ComplexType>(2, 3, (i, j) => (j < 2 ? new SubComplexNumber(i <= j ? 2 : 0, 0) : new SubComplexNumber(4, -0)));
                    LAPACK.trsm_left_upper_block(blkFast, 0, 2);
                    LAPACK.trsm_left_upper_block(blkRef, 0, 2);
                    for (let i = 0; i < 2; i++) {
                        expect(Object.is(Complex.imagToNumber(blkFast.data[i + 4]), Complex.imagToNumber(blkRef.data[i + 4]))).toBe(true);
                    }

                    const luFast = MatrixStorage.create<ComplexType>(2, 2, (i, j) => new ComplexNumber(i === j ? 2 : 0, 0));
                    const luRef = MatrixStorage.create<ComplexType>(2, 2, (i, j) => new SubComplexNumber(i === j ? 2 : 0, 0));
                    const rhsFast = MatrixStorage.create<ComplexType>(2, 1, () => new ComplexNumber(4, -0));
                    const rhsRef = MatrixStorage.create<ComplexType>(2, 1, () => new SubComplexNumber(4, -0));
                    const xFast = LAPACK.getrs(luFast, [0, 1], rhsFast);
                    const xRef = LAPACK.getrs(luRef, [0, 1], rhsRef);
                    for (let i = 0; i < 2; i++) {
                        expect(Object.is(Complex.imagToNumber(xFast.data[i]), Complex.imagToNumber(xRef.data[i]))).toBe(true);
                    }

                    const cLarfLeftFast = new MultiArray([2, 1], () => new ComplexNumber(3, -0));
                    const cLarfLeftRef = new MultiArray([2, 1], () => new SubComplexNumber(3, -0));
                    LAPACK.larf_left(cLarfLeftFast, [new ComplexNumber(1, 0), new ComplexNumber(0, 0)], new ComplexNumber(2, 0), 0, 0);
                    LAPACK.larf_left(cLarfLeftRef, [new SubComplexNumber(1, 0), new SubComplexNumber(0, 0)], new SubComplexNumber(2, 0), 0, 0);
                    for (let i = 0; i < 2; i++) {
                        expect(Object.is(Complex.imagToNumber(cLarfLeftFast.array[i] as ComplexType), Complex.imagToNumber(cLarfLeftRef.array[i] as ComplexType))).toBe(true);
                    }

                    const cLarfFast = new MultiArray([2, 1], () => new ComplexNumber(3, -0));
                    const cLarfRef = new MultiArray([2, 1], () => new SubComplexNumber(3, -0));
                    LAPACK.larf('L', cLarfFast, [new ComplexNumber(1, 0), new ComplexNumber(0, 0)], new ComplexNumber(2, 0), 0, 0);
                    LAPACK.larf('L', cLarfRef, [new SubComplexNumber(1, 0), new SubComplexNumber(0, 0)], new SubComplexNumber(2, 0), 0, 0);
                    for (let i = 0; i < 2; i++) {
                        expect(Object.is(Complex.imagToNumber(cLarfFast.array[i] as ComplexType), Complex.imagToNumber(cLarfRef.array[i] as ComplexType))).toBe(true);
                    }

                    // CoreFunctions.prod resets -0 imaginary accumulator to +0 on subsequent real multiply
                    const prodArr = new MultiArray([3, 1]);
                    prodArr.array = [new ComplexNumber(-1, -2), new ComplexNumber(0, 0), new ComplexNumber(2, 0)];
                    MultiArray.setType(prodArr);
                    const prodRes = CoreFunctions.prod(prodArr) as ComplexNumber;
                    const expectedProd = Complex.mul(Complex.mul(new ComplexNumber(-1, -2), new ComplexNumber(0, 0)), new ComplexNumber(2, 0)) as ComplexNumber;
                    expect(Object.is(prodRes.re, expectedProd.re)).toBe(true);
                    expect(Object.is(prodRes.im, expectedProd.im)).toBe(true);
                });
            });
        });
    });
});
