import { type MatrixRef, type VectorRef, vectorRef, vectorMap } from './ArrayReference';
import { MatrixStorage } from './MatrixStorage';
import { Complex, ComplexType } from './Complex';
import { type ElementType, MultiArray } from './MultiArray';
import { MultiArrayStorage } from './MultiArrayStorage';

/**
 * Runtime configuration for BLAS helper implementations.
 */
export type BLASConfig = {
    /**
     * Minimum operation-size estimate before blocked matrix multiplication is
     * preferred over the simple kernel.
     */
    blockThreshold: number;
    /**
     * Tile size used by blocked matrix multiplication.
     */
    blockSize: number;
};
/** Public list of accepted `BLAS.set` configuration keys. */
export const BLASConfigKeyTable: (keyof BLASConfig)[] = ['blockThreshold', 'blockSize'];
const BLASConfigKeySet = new Set<keyof BLASConfig>(BLASConfigKeyTable);
/** Default configuration values used to initialize `BLAS.settings`. */
const defaultSettings: Partial<BLASConfig> = {
    blockThreshold: 1e5 /* (≈ 300×300) */,
    blockSize: 64,
};

/**
 * Side selector used by BLAS/LAPACK-style routines.
 */
type SideType = 'L' | 'R';

/**
 * Triangle selector used by BLAS/LAPACK-style routines.
 */
type UploType = 'U' | 'L';

/**
 * Operation selector for no-transpose, transpose, and conjugate-transpose.
 */
type TransType = 'N' | 'T' | 'C';

/**
 * # BLAS (Basic Linear Algebra Subprograms)
 *
 * The BLAS (Basic Linear Algebra Subprograms) are routines that provide
 * standard building blocks for performing basic vector and matrix operations.
 * The Level 1 BLAS perform scalar, vector and vector-vector operations, the
 * Level 2 BLAS perform matrix-vector operations, and the Level 3 BLAS perform
 * matrix-matrix operations.
 *
 * ## References
 * - [Wikipedia — Basic Linear Algebra Subprograms](https://en.wikipedia.org/wiki/Basic_Linear_Algebra_Subprograms)
 * - [BLAS (Basic Linear Algebra Subprograms) — Netlib reference implementation](https://www.netlib.org/blas/)
 * - [BLAS Quick Reference Guide](https://www.netlib.org/blas/blas.pdf)
 * - https://github.com/Reference-LAPACK/lapack/tree/master/BLAS/SRC
 *
 * Matrices use MatrixRef<ComplexType>: data[offset + i + j*leadingDimension].
 * Vectors use VectorRef<ComplexType>: data[offset + i*increment]. Both borrow
 * the canonical column-major Array; rows, columns and submatrices require only
 * metadata, without packing, implicit transposition or a publication buffer.
 * Submatrices retain their parent's leading dimension. Signed vector increments
 * start at the descriptor's explicit first offset. Callers keep descriptors valid
 * throughout a call and must respect each routine's mutation/aliasing contract.
 * Array slots contain complex objects; no binary ABI or object contiguity is implied.
 * Existing arithmetic, branch behavior and copy protocols remain intentional.
 */
abstract class BLAS {
    /**
     * Immutable snapshot of default BLAS settings.
     */
    public static readonly defaultSettings: BLASConfig = Object.assign({}, defaultSettings as BLASConfig);

    /**
     * Mutable current BLAS settings.
     */
    public static readonly settings: BLASConfig = BLAS.defaultSettings;

    /**
     * Update BLAS runtime configuration.
     *
     * Unknown keys are rejected so misspelled tuning options do not silently
     * change numerical behavior or performance expectations.
     *
     * @param config Partial configuration object.
     * @throws Error when a configuration key is unknown.
     */
    public static readonly set = (config: Partial<BLASConfig>): void => {
        const entries = Object.entries(config);
        entries.forEach((entry) => {
            if (BLASConfigKeySet.has(entry[0] as keyof BLASConfig)) {
                BLAS.settings[entry[0] as keyof BLASConfig] = entry[1];
            } else {
                throw new Error(`BLAS.set: invalid configuration parameter: ${entry[0]}`);
            }
        });
    };

    /**
     * =====================================
     * Level 1 BLAS: vector, O(n) operations
     * =====================================
     */

    /**
     * BLAS AXPY generalized to column-major matrix storage: `Y <- alpha * X + Y`.
     *
     * `Y` is modified in place and returned for convenience. Both matrices must
     * have the same matrix shape.
     *
     * @param alpha Complex scalar multiplier.
     * @param X Source matrix.
     * @param Y Target matrix, modified in place.
     * @returns The mutated `Y` matrix.
     */
    public static readonly axpy = (alpha: ComplexType, X: MatrixRef<ComplexType>, Y: MatrixRef<ComplexType>): MatrixRef<ComplexType> => {
        const m = X.rows;
        const n = MatrixStorage.requiredColumns(X);
        for (let i = 0; i < m; i++) {
            const Xi = MatrixStorage.row(X, i) as VectorRef<ComplexType>;
            const Yi = MatrixStorage.row(Y, i) as VectorRef<ComplexType>;
            for (let j = 0; j < n; j++) {
                Yi.data[Yi.offset + j * Yi.increment] = Complex.add(
                    Yi.data[Yi.offset + j * Yi.increment],
                    Complex.mul(alpha, Xi.data[Xi.offset + j * Xi.increment]) as ComplexType,
                ) as ComplexType;
            }
        }
        return Y;
    };

    /**
     * BLAS SCAL: scales a vector by a scalar.
     *
     * Performs the operation:
     *   x[i] ← alpha * x[i],  i = 0, ..., x.length - 1
     *
     * The operation is performed in-place.
     *
     * NOTE:
     * - The vector x is interpreted as a column vector (n×1),
     *   referenced by a VectorRef.
     *
     * @param alpha Complex scalar multiplier
     * @param x Vector to be scaled (in-place)
     */
    public static readonly scal = (alpha: ComplexType, x: VectorRef<ComplexType>): void => {
        for (let i = 0; i < x.length; i++) {
            const p = x.offset + i * x.increment;
            x.data[p] = Complex.mul(alpha, x.data[p]);
        }
    };

    /**
     * Deep-copy a raw BLAS vector or column-major matrix.
     *
     * The descriptor determines the vector-versus-matrix shape. It copies every complex cell so
     * callers can mutate the result without aliasing the source.
     *
     * @param A Raw complex vector or column-major matrix.
     * @returns A shape-preserving deep copy.
     */
    public static readonly copy = copyNumericStorage;

    /**
     * Unconjugated dot product of two complex vectors.
     *
     * Computes:
     *      sum_{i=0}^{n-1} x[i] * y[i]
     *
     * This corresponds to the BLAS routine ZDOTU.
     *
     * @param x Complex vector
     * @param y Complex vector
     * @returns Complex dot product
     */
    public static readonly dotu = (x: VectorRef<ComplexType>, y: VectorRef<ComplexType>): ComplexType => {
        const n = x.length;
        let sum = Complex.zero();
        for (let i = 0; i < n; i++) {
            Complex.mulAndSumTo(sum, x.data[x.offset + i * x.increment] as ComplexType, y.data[y.offset + i * y.increment] as ComplexType);
        }
        return sum;
    };

    /**
     * Dot product of two vectors.
     *
     * Computes:
     *      sum_{i=0}^{n-1} x[i] * y[i]
     *
     * NOTE:
     * In the MathJSLab engine, this function is an alias of DOTU.
     * For real vectors, DOT, DOTU and DOTC are numerically equivalent.
     *
     * This corresponds to:
     *  - SDOT / DDOT (real BLAS)
     *  - ZDOTU / CDOTU (complex BLAS)
     *
     * @param x Vector
     * @param y Vector
     * @returns Dot product
     */
    public static readonly dot = BLAS.dotu;

    /**
     * BLAS DOTC: Conjugated dot product of two complex vectors.
     *
     * Computes:
     *      sum_{i=0}^{n-1} conj(x[i]) * y[i]
     *
     * This corresponds to the BLAS routine ZDOTC.
     *
     * @param x Complex vector (conjugated)
     * @param y Complex vector
     * @returns Complex dot product
     */
    public static readonly dotc = (x: VectorRef<ComplexType>, y: VectorRef<ComplexType>): ComplexType => {
        const n = x.length;
        let sum = Complex.zero();
        for (let i = 0; i < n; i++) {
            Complex.mulAndSumTo(sum, Complex.conj(x.data[x.offset + i * x.increment] as ComplexType), y.data[y.offset + i * y.increment] as ComplexType);
        }
        return sum;
    };

    /**
     * Return the squared Euclidean norm of the slice R[startRow..m-1, col].
     * Result is returned as a ComplexType whose imaginary part is zero (real value).
     *
     * Equivalent (conceptually) to (ZNRM2(R[startRow: m-1, col]))^2 but computed directly.
     *
     * @param R MultiArray
     * @param col column index
     * @param startRow starting row (inclusive)
     * @param m number of rows in R (or row limit)
     * @returns ComplexType representing the real value sum_i |R[i,col]|^2
     */
    public static readonly nrm2sq = (x: VectorRef<ComplexType>): ComplexType => {
        let s = Complex.zero();
        for (let i = 0; i < x.length; i++) {
            const v = x.data[x.offset + i * x.increment];
            Complex.mulAndSumTo(s, v, Complex.conj(v));
        }
        return Complex.create(s.re);
    };

    /**
     * Return the Euclidean norm (sqrt of sum |x_i|^2) as a ComplexType whose imaginary part is zero.
     * This is the direct analogue of LAPACK's ZNRM2.
     *
     * TODO: implement using `LAPACK.lassq`.
     *
     * @param R MultiArray
     * @param col column index
     * @param startRow starting row (inclusive)
     * @param m number of rows in R (or row limit)
     */

    /**
     * BLAS NRM2: Computes the Euclidean norm of a vector using scaling
     * to avoid overflow and underflow.
     *
     * For a complex vector x:
     *     nrm2(x) = sqrt( sum_i |x_i|^2 )
     *
     * This implementation follows the LAPACK/BLAS LASSQ strategy.
     *
     * @param x Vector of ComplexType
     * @returns Euclidean norm as a real ComplexType
     */
    public static readonly nrm2 = (x: VectorRef<ComplexType>): ComplexType => {
        let scale = Complex.zero(); // real >= 0
        let sumsq = Complex.one(); // real >= 1

        for (let i = 0; i < x.length; i++) {
            const xi = x.data[x.offset + i * x.increment] as ComplexType;

            // const re = Complex.absReal(xi);
            // const im = Complex.absImag(xi);
            const re = Complex.abs(Complex.real(xi));
            const im = Complex.abs(Complex.imag(xi));

            if (Complex.toBoolean(Complex.ne(re, Complex.zero()))) {
                if (Complex.lt(scale, re)) {
                    const r = Complex.rdiv(scale, re);
                    sumsq = Complex.add(Complex.one(), Complex.mul(sumsq, Complex.mul(r, r))) as ComplexType;
                    scale = re;
                } else {
                    const r = Complex.rdiv(re, scale);
                    sumsq = Complex.add(sumsq, Complex.mul(r, r)) as ComplexType;
                }
            }

            if (Complex.toBoolean(Complex.ne(im, Complex.zero()))) {
                if (Complex.lt(scale, im)) {
                    const r = Complex.rdiv(scale, im);
                    sumsq = Complex.add(Complex.one(), Complex.mul(sumsq, Complex.mul(r, r))) as ComplexType;
                    scale = im;
                } else {
                    const r = Complex.rdiv(im, scale);
                    sumsq = Complex.add(sumsq, Complex.mul(r, r)) as ComplexType;
                }
            }
        }

        if (Complex.toBoolean(Complex.eq(scale, Complex.zero()))) {
            return Complex.zero();
        }

        return Complex.mul(scale, Complex.sqrt(sumsq)) as ComplexType;
    };

    /**
     * =============================================
     * Level 2 BLAS: matrix-vector, O(n²) operations
     * =============================================
     */

    /**
     * Complex general matrix-vector multiplication (ZGEMV, NoTrans).
     *
     * Computes:
     *      y := alpha * A * x + beta * y
     *
     * Matrix A is a borrowed column-major descriptor.
     * Vectors x and y are ComplexType[].
     * Offsets allow operating on submatrices and subvectors (LAPACK-style).
     *
     * @param A     Matrix descriptor
     * @param m     Number of rows of submatrix A
     * @param n     Number of columns of submatrix A
     * @param rowA  Starting row offset in A
     * @param colA  Starting column offset in A
     * @param x     Input vector
     * @param rowX  Offset in x
     * @param y     In/out vector
     * @param rowY  Offset in y
     * @param alpha Scalar multiplier for A*x
     * @param beta  Scalar multiplier for y
     */
    public static readonly gemv = (
        A: MatrixRef<ComplexType>,
        x: VectorRef<ComplexType>,
        y: VectorRef<ComplexType>,
        alpha: ComplexType,
        beta: ComplexType,
        trans: 'N' | 'T' | 'C' = 'N',
    ): void => {
        const m = A.rows,
            n = A.columns,
            rowA = 0,
            colA = 0,
            rowX = 0,
            rowY = 0;

        const lenY = trans === 'N' ? m : n;
        const lenDot = trans === 'N' ? n : m;

        // y := beta * y
        for (let i = 0; i < lenY; i++) {
            y.data[y.offset + (rowY + i) * y.increment] = Complex.eq(beta, Complex.zero())
                ? Complex.zero()
                : Complex.eq(beta, Complex.one())
                  ? y.data[y.offset + (rowY + i) * y.increment]
                  : Complex.mul(beta, y.data[y.offset + (rowY + i) * y.increment]);
        }

        // y += alpha * op(A) * x
        for (let i = 0; i < lenY; i++) {
            let acc = Complex.zero();
            for (let j = 0; j < lenDot; j++) {
                const aij =
                    trans === 'N'
                        ? A.data[A.offset + (rowA + i) + (colA + j) * A.leadingDimension]
                        : trans === 'T'
                          ? A.data[A.offset + (rowA + j) + (colA + i) * A.leadingDimension]
                          : Complex.conj(A.data[A.offset + (rowA + j) + (colA + i) * A.leadingDimension]);
                Complex.mulAndSumTo(acc, aij, x.data[x.offset + (rowX + j) * x.increment]);
            }
            Complex.mulAndSumTo(y.data[y.offset + (rowY + i) * y.increment], alpha, acc);
        }
    };

    /**
     * Solve a triangular system:
     *
     *   A * x = b        (transA = 'N')
     *   A^T * x = b      (transA = 'T')
     *   A^H * x = b      (transA = 'C')
     *
     * where A is triangular and x is a vector.
     *
     * This is the BLAS Level-2 TRSV analogue.
     *
     * NOTE:
     * - x is interpreted as a column vector (n×1), addressed through its offset
     *   and signed increment.
     *
     * @param A Triangular matrix (n × n), column-major
     * @param x Right-hand side vector (length n), interpreted as column
     * @param opts Options: uplo, transA, unitDiagonal
     * @returns Solution vector x (length n)
     */
    public static readonly trsv = (
        A: MatrixRef<ComplexType>,
        x: VectorRef<ComplexType>,
        opts: { uplo: 'lower' | 'upper'; transA: 'N' | 'T' | 'C'; unitDiagonal: boolean },
    ): VectorRef<ComplexType> => {
        const n = A.rows;
        if (A.columns !== n) throw new Error('BLAS.trsv: A must be square.');
        if (x.length !== n) throw new Error('BLAS.trsv: x has incompatible dimension.');
        const B = MatrixStorage.create(n, 1, (i) => x.data[x.offset + i * x.increment]);
        const X = BLAS.trsm(A, B, { side: 'left', ...opts });
        return vectorRef(X.data, X.offset, X.rows);
    };

    /**
     * Rank-1 update `A := A + alpha * x * y^H`
     * For complex-case conjugate on second vector (gerc style).
     * A: m x n as MatrixRef<ComplexType>, x length m, y length n
     *
     * @param A Base matrix updated in place.
     * @param alpha
     * @param x Borrowed vector of length A.rows.
     * @param y Borrowed vector of length A.columns.
     */
    public static readonly ger = (A: MatrixRef<ComplexType>, alpha: ComplexType, x: VectorRef<ComplexType>, y: VectorRef<ComplexType>): void => {
        if (Complex.realIsZero(Complex.abs(alpha))) return;
        for (let i = 0; i < A.rows; i++) {
            const alphaXi = Complex.mul(alpha, x.data[x.offset + i * x.increment]);
            for (let j = 0; j < A.columns; j++) Complex.mulAndSumTo(A.data[A.offset + i + j * A.leadingDimension], alphaXi, Complex.conj(y.data[y.offset + j * y.increment]));
        }
    };

    /**
     * Rank-1 update (no conjugation):
     *   C[i0+i][j0+j] += alpha * x[i] * y[j]
     *
     * This corresponds to BLAS GERU.
     */
    public static readonly geru = (x: VectorRef<ComplexType>, y: VectorRef<ComplexType>, alpha: ComplexType, C: MatrixRef<ComplexType>): void => {
        const i0 = 0,
            j0 = 0;

        if (Complex.realIsZero(Complex.abs(alpha))) return;

        for (let i = 0; i < x.length; i++) {
            const xi = x.data[x.offset + i * x.increment];
            const Ci = MatrixStorage.row(C, i0 + i);
            for (let j = 0; j < y.length; j++) {
                // Ci[j0 + j] += alpha * xi * y[j]
                Complex.mulAndSumTo(Ci.data[Ci.offset + (j0 + j) * Ci.increment], alpha, Complex.mul(xi, y.data[y.offset + j * y.increment]));
            }
        }
    };

    /**
     * Complex rank-1 update with conjugation on `y`
     * > > `C := C + alpha * x * y^H`
     *
     * @param x Borrowed vector with length `m`.
     * @param y Borrowed vector with length `n`.
     * @param C Column-major matrix descriptor [`m x n`] (complex).
     */
    public static readonly gerc = (x: VectorRef<ComplexType>, y: VectorRef<ComplexType>, alpha: ComplexType, C: MatrixRef<ComplexType>): void => {
        const rowOffset = 0,
            colOffset = 0;

        for (let i = 0; i < x.length; i++) {
            const xi = x.data[x.offset + i * x.increment];
            const Ci = MatrixStorage.row(C, rowOffset + i);
            for (let j = 0; j < y.length; j++) {
                Ci.data[Ci.offset + (colOffset + j) * Ci.increment] = Complex.add(
                    Ci.data[Ci.offset + (colOffset + j) * Ci.increment],
                    Complex.mul(alpha, Complex.mul(xi, Complex.conj(y.data[y.offset + j * y.increment]))),
                );
            }
        }
    };

    /**
     * Complex rank-1 update with conjugation on `x`
     * > > `C := C + conj(x) * y^H`
     * Notes:
     * - `x` and `y` can be 1D MultiArrays with arbitrary strides
     * - Result is stored in `C`
     * @param x `MultiArray` (vector)
     * @param y `MultiArray` (vector)
     * @param C `MultiArray` [`m x n`]
     */
    public static readonly gerc_nd = (x: MultiArray, y: MultiArray, C: MultiArray): void => {
        // Flatten x and y to 1D arrays
        const xFlat: ComplexType[] = [];
        for (let i = 0; i < MultiArray.linearLength(x); i++) {
            const [row, col] = MultiArray.linearIndexToMultiArrayRowColumn(x.dimension[0], x.dimension[1], i);
            xFlat.push(x.array[MultiArrayStorage.rowColumnIndex(x.dimension, row, col)] as ComplexType);
        }
        const yFlat: ComplexType[] = [];
        for (let j = 0; j < MultiArray.linearLength(y); j++) {
            const [row, col] = MultiArray.linearIndexToMultiArrayRowColumn(y.dimension[0], y.dimension[1], j);
            yFlat.push(y.array[MultiArrayStorage.rowColumnIndex(y.dimension, row, col)] as ComplexType);
        }
        const m = xFlat.length;
        const n = yFlat.length;
        if (C.dimension[0] !== m || C.dimension[1] !== n) {
            throw new Error(`BLAS.gerc_nd: dimension mismatch (C is ${C.dimension[0]}x${C.dimension[1]}, x is ${m}, y is ${n})`);
        }
        // Rank-1 update: C[i,j] += conj(x[i]) * y[j]
        for (let i = 0; i < m; i++) {
            const xiConj = Complex.conj(xFlat[i]);
            for (let j = 0; j < n; j++) {
                const prod = Complex.mul(xiConj, yFlat[j]);
                if (!C.array[MultiArrayStorage.rowColumnIndex(C.dimension, i, j)]) {
                    C.array[MultiArrayStorage.rowColumnIndex(C.dimension, i, j)] = Complex.copy(prod);
                } else {
                    C.array[MultiArrayStorage.rowColumnIndex(C.dimension, i, j)] = Complex.add(C.array[MultiArrayStorage.rowColumnIndex(C.dimension, i, j)] as ComplexType, prod);
                }
            }
        }
        MultiArray.setType(C);
    };

    /**
     * ND-aware, direct:
     * > > `C := C + conj(x) * y^H`
     * Notes:
     * - No flattening/copying; uses MultiArray linear <-> row/col conversion
     * - `x` and `y` can be slices from higher-dim MultiArrays
     * @param x 1D `MultiArray` (vector)
     * @param y 1D `MultiArray` (vector)
     * @param C 2D `MultiArray` [`m x n`]
     */
    public static readonly gerc_nd_direct = (x: MultiArray, y: MultiArray, C: MultiArray): void => {
        const m = MultiArray.linearLength(x);
        const n = MultiArray.linearLength(y);
        if (C.dimension[0] !== m || C.dimension[1] !== n) {
            throw new Error(`BLAS.gerc_nd_direct: dimension mismatch (C is ${C.dimension[0]}x${C.dimension[1]}, x is ${m}, y is ${n})`);
        }
        const pageLengthX = x.dimension[0] * (x.dimension[1] || 1);
        const pageLengthY = y.dimension[0] * (y.dimension[1] || 1);
        const pageLengthC = C.dimension[0] * C.dimension[1];
        for (let iLin = 0; iLin < m; iLin++) {
            const [xRow, xCol] = MultiArray.linearIndexToMultiArrayRowColumn(x.dimension[0], x.dimension[1] || 1, iLin);
            const xiConj = Complex.conj(x.array[MultiArrayStorage.rowColumnIndex(x.dimension, xRow, xCol)] as ComplexType);
            for (let jLin = 0; jLin < n; jLin++) {
                const [yRow, yCol] = MultiArray.linearIndexToMultiArrayRowColumn(y.dimension[0], y.dimension[1] || 1, jLin);
                const yVal = y.array[MultiArrayStorage.rowColumnIndex(y.dimension, yRow, yCol)] as ComplexType;
                // Map to presentation row/column coordinates in C
                const [cRow, cCol] = MultiArray.linearIndexToMultiArrayRowColumn(C.dimension[0], C.dimension[1], iLin + jLin * m);
                if (!C.array[MultiArrayStorage.rowColumnIndex(C.dimension, cRow, cCol)]) {
                    C.array[MultiArrayStorage.rowColumnIndex(C.dimension, cRow, cCol)] = Complex.mul(xiConj, yVal);
                } else {
                    C.array[MultiArrayStorage.rowColumnIndex(C.dimension, cRow, cCol)] = Complex.add(
                        C.array[MultiArrayStorage.rowColumnIndex(C.dimension, cRow, cCol)] as ComplexType,
                        Complex.mul(xiConj, yVal),
                    );
                }
            }
        }
        MultiArray.setType(C);
    };

    /**
     * ==========================
     * Level 2 BLAS: band storage
     * ==========================
     */

    /**
     * ============================
     * Level 2 BLAS: packed storage
     * ============================
     */

    /**
     * =============================================
     * Level 3 BLAS: matrix-matrix, O(n³) operations
     * =============================================
     */

    /**
     * Blocked multiplication kernel for complex matrices.
     * Multiply a sub-block of `A` and `B` and accumulate into `R`.
     *
     * Computes the block:
     *   `R[ii:iMax-1][jj:jMax-1] += A[ii:iMax-1, kk:kMax-1] * B[kk:kMax-1, jj:jMax-1]`
     *
     * @param A left matrix (`m x k`)
     * @param B right matrix (`k x n`)
     * @param R result matrix (`m x n`), updated in-place
     * @param ii..iMax row range in `A` and `R` (`i`)
     * @param jj..jMax col range in `B` and `R` / resulting columns (`j`)
     * @param kk..kMax inner dimension range (columns of `A` / rows of `B`)
     */
    public static readonly gemm_kernel = (
        A: MatrixRef<ComplexType>,
        B: MatrixRef<ComplexType>,
        R: MatrixRef<ComplexType>,
        ii: number,
        iMax: number,
        jj: number,
        jMax: number,
        kk: number,
        kMax: number,
    ): void => {
        for (let i = ii; i < iMax; i++) {
            const Ai = MatrixStorage.row(A, i);
            const Ri = MatrixStorage.row(R, i);
            for (let j = jj; j < jMax; j++) {
                let sum = Ri.data[Ri.offset + j * Ri.increment] ?? Complex.zero();
                for (let k = kk; k < kMax; k++) {
                    Complex.mulAndSumTo(sum as ComplexType, Ai.data[Ai.offset + k * Ai.increment] as ComplexType, B.data[B.offset + k + j * B.leadingDimension] as ComplexType);
                }
                Ri.data[Ri.offset + j * Ri.increment] = sum;
            }
        }
    };

    /**
     * Complex general matrix-matrix multiplication. Hybrid
     * implementation: simple for small matrices, blocked for large ones. Uses
     * `ComplexType` elements with fully preallocated result positions.
     *
     * Computes:
     * > > `C := alpha * A * B + beta * C`
     *
     * Uses blocked multiplication for large matrices and simple triple loop for small ones.
     *
     * A: `m x k`, B: `k x n`, C: `m x n` - all `MatrixRef<ComplexType>`
     * Uses blocking on k dimension and on i/j using `BLAS.settings.blockSize`.
     *
     * @param alpha scalar multiplier for `A*B`
     * @param A left matrix (`m x k`)
     * @param B right matrix (`k x n`)
     * @param beta scalar multiplier for `C`
     * @param C result matrix (`m x n`), updated in-place
     * @param blockSize Optional tile size, otherwise the configured size.
     */
    public static readonly gemm = (alpha: ComplexType, A: MatrixRef<ComplexType>, B: MatrixRef<ComplexType>, beta: ComplexType, C: MatrixRef<ComplexType>, blockSize?: number): void => {
        const m = A.rows,
            k = A.columns,
            n = B.columns;

        // Quick return: if alpha == 0, scale C by beta and exit
        if (Complex.realIsZero(Complex.abs(alpha))) {
            for (let i = 0; i < m; i++) {
                const Ci = MatrixStorage.row(C, i);
                for (let j = 0; j < n; j++) {
                    Ci.data[Ci.offset + j * Ci.increment] = Complex.mul(beta, Ci.data[Ci.offset + j * Ci.increment]);
                }
            }
            return;
        }
        // Step 1: scale C by beta if beta != 1
        if (!Complex.eq(beta, Complex.one())) {
            for (let i = 0; i < m; i++) {
                const Ci = MatrixStorage.row(C, i);
                for (let j = 0; j < n; j++) {
                    Ci.data[Ci.offset + j * Ci.increment] = Complex.mul(beta, Ci.data[Ci.offset + j * Ci.increment]);
                }
            }
        }
        // Step 2: determine whether to use blocking
        const useBlocking = m * k * n > BLAS.settings.blockThreshold;
        if (useBlocking) {
            // Blocked multiplication
            for (let ii = 0; ii < m; ii += blockSize ?? BLAS.settings.blockSize) {
                const iMax = Math.min(ii + (blockSize ?? BLAS.settings.blockSize), m);
                for (let kk = 0; kk < k; kk += blockSize ?? BLAS.settings.blockSize) {
                    const kMax = Math.min(kk + (blockSize ?? BLAS.settings.blockSize), k);
                    for (let jj = 0; jj < n; jj += blockSize ?? BLAS.settings.blockSize) {
                        const jMax = Math.min(jj + (blockSize ?? BLAS.settings.blockSize), n);
                        // delegate to gemm_kernel
                        BLAS.gemm_kernel(A, B, C, ii, iMax, jj, jMax, kk, kMax);
                    }
                }
            }
        } else {
            // Small matrices: simple triple loop
            for (let i = 0; i < m; i++) {
                const Ai = MatrixStorage.row(A, i);
                const Ci = MatrixStorage.row(C, i);
                for (let j = 0; j < n; j++) {
                    let sum = Complex.zero();
                    for (let kk2 = 0; kk2 < k; kk2++) {
                        Complex.mulAndSumTo(sum as ComplexType, Ai.data[Ai.offset + kk2 * Ai.increment] as ComplexType, B.data[B.offset + kk2 + j * B.leadingDimension] as ComplexType);
                    }
                    Ci.data[Ci.offset + j * Ci.increment] = Complex.add(Ci.data[Ci.offset + j * Ci.increment] as ComplexType, Complex.mul(alpha, sum));
                }
            }
        }
    };

    /**
     * Blocked matrix multiply (column-major):
     *
     * > > C := alpha * A * B + beta * C
     *
     * - A: m x k
     * - B: k x n
     * - C: m x n
     *
     * All matrices directly reference column-major storage.
     *
     * blockSize controls the cache-tile size.
     */
    public static readonly gemm_block = (
        A: MatrixRef<ComplexType>,
        B: MatrixRef<ComplexType>,
        C: MatrixRef<ComplexType>,
        alpha: ComplexType,
        beta: ComplexType,
        blockSize?: number,
    ): void => {
        const m = A.rows;
        const kA = (A.rows ? A.columns : undefined) ?? 0;
        const kB = B.rows;
        const n = (B.rows ? B.columns : undefined) ?? 0;

        // dimension checks
        if (kA !== kB) {
            throw new Error('BLAS.gemm_block: inner dimensions mismatch A.cols != B.rows');
        }
        if (C.rows !== m || (C.rows ? C.columns : undefined) !== n) {
            throw new Error('BLAS.gemm_block: output dimension mismatch with C');
        }

        // Quick exit: alpha == 0, so only C := beta * C is required.
        if (Complex.realIsZero(Complex.abs(alpha))) {
            if (Complex.realIsZero(Complex.abs(beta))) {
                // C := 0
                for (let i = 0; i < m; i++) {
                    for (let j = 0; j < n; j++) {
                        C.data[C.offset + i + j * C.leadingDimension] = Complex.zero();
                    }
                }
            } else if (Complex.toBoolean(Complex.ne(beta, Complex.one()))) {
                // C := beta * C
                for (let i = 0; i < m; i++) {
                    for (let j = 0; j < n; j++) {
                        C.data[C.offset + i + j * C.leadingDimension] = Complex.mul(beta, C.data[C.offset + i + j * C.leadingDimension]);
                    }
                }
            }
            // beta == 1, so nothing remains to do.
            return;
        }

        const bs = Math.max(1, Math.floor(blockSize ?? BLAS.settings.blockSize));

        for (let ii = 0; ii < m; ii += bs) {
            const iEnd = Math.min(ii + bs, m);

            for (let jj = 0; jj < n; jj += bs) {
                const jEnd = Math.min(jj + bs, n);

                // Initialize C block with beta * C (or zero)
                for (let i = ii; i < iEnd; i++) {
                    for (let j = jj; j < jEnd; j++) {
                        if (Complex.realIsZero(Complex.abs(beta))) {
                            C.data[C.offset + i + j * C.leadingDimension] = Complex.zero();
                        } else if (Complex.toBoolean(Complex.ne(beta, Complex.one()))) {
                            C.data[C.offset + i + j * C.leadingDimension] = Complex.mul(beta, C.data[C.offset + i + j * C.leadingDimension]);
                        }
                    }
                }

                for (let kk = 0; kk < kA; kk += bs) {
                    const kEnd = Math.min(kk + bs, kA);

                    // Multiply sub-blocks
                    for (let i = ii; i < iEnd; i++) {
                        const Ai = MatrixStorage.row(A, i);
                        const Ci = MatrixStorage.row(C, i);

                        for (let k = kk; k < kEnd; k++) {
                            const a_ik = Ai.data[Ai.offset + k * Ai.increment];
                            if (Complex.realIsZero(Complex.abs(a_ik))) continue;

                            for (let j = jj; j < jEnd; j++) {
                                // Ci[j] += alpha * a_ik * B[k][j]
                                const prod = Complex.mul(a_ik, B.data[B.offset + k + j * B.leadingDimension]);
                                const scaled = Complex.mul(alpha, prod);
                                Ci.data[Ci.offset + j * Ci.increment] = Complex.add(Ci.data[Ci.offset + j * Ci.increment], scaled);
                            }
                        }
                    }
                }
            }
        }
    };

    /**
     * Core BLAS TRSM (column-major).
     *
     * Solves:
     *   side = 'left'  : op(A) * X = B
     *   side = 'right' : X * op(A) = B
     *
     * A must be square.
     * A new set of positions is returned as X; initial payload references are shared with B.
     */
    public static readonly trsm = (
        A: MatrixRef<ComplexType>,
        B: MatrixRef<ComplexType>,
        opts?: {
            side?: 'left' | 'right';
            uplo?: 'upper' | 'lower';
            transA?: 'N' | 'T' | 'C';
            unitDiagonal?: boolean;
        },
    ): MatrixRef<ComplexType> => {
        const side = opts?.side ?? 'left';
        const uplo = opts?.uplo ?? 'upper';
        const transA = opts?.transA ?? 'N';
        const unitDiagonal = opts?.unitDiagonal ?? false;

        const m = B.rows;
        const n = (B.rows ? B.columns : undefined) ?? 0;

        if (A.rows !== (A.rows ? A.columns : undefined)) {
            throw new Error('BLAS.trsm: A must be square.');
        }
        if ((side === 'left' && A.rows !== m) || (side === 'right' && A.rows !== n)) {
            throw new Error('BLAS.trsm: nonconformant dimensions.');
        }

        // X := copy(B)
        const X: MatrixRef<ComplexType> = MatrixStorage.map(B, (_value, _rowIndex, _column) => ((v) => v)(_value));

        // op(A) accessor
        const getA = (i: number, j: number): ComplexType => {
            if (transA === 'N') return A.data[A.offset + i + j * A.leadingDimension];
            if (transA === 'T') return A.data[A.offset + j + i * A.leadingDimension];
            return Complex.conj(A.data[A.offset + j + i * A.leadingDimension]);
        };

        if (side === 'left') {
            const upper = (uplo === 'upper' && transA === 'N') || (uplo === 'lower' && transA !== 'N');

            if (upper) {
                for (let j = 0; j < n; j++) {
                    for (let i = m - 1; i >= 0; i--) {
                        let sum = X.data[X.offset + i + j * X.leadingDimension];
                        for (let k = i + 1; k < m; k++) {
                            sum = Complex.sub(sum, Complex.mul(getA(i, k), X.data[X.offset + k + j * X.leadingDimension]));
                        }
                        if (!unitDiagonal) {
                            sum = Complex.rdiv(sum, getA(i, i));
                        }
                        X.data[X.offset + i + j * X.leadingDimension] = sum;
                    }
                }
            } else {
                for (let j = 0; j < n; j++) {
                    for (let i = 0; i < m; i++) {
                        let sum = X.data[X.offset + i + j * X.leadingDimension];
                        for (let k = 0; k < i; k++) {
                            sum = Complex.sub(sum, Complex.mul(getA(i, k), X.data[X.offset + k + j * X.leadingDimension]));
                        }
                        if (!unitDiagonal) {
                            sum = Complex.rdiv(sum, getA(i, i));
                        }
                        X.data[X.offset + i + j * X.leadingDimension] = sum;
                    }
                }
            }
        } else {
            const upper = (uplo === 'upper' && transA === 'N') || (uplo === 'lower' && transA !== 'N');

            if (upper) {
                for (let i = 0; i < m; i++) {
                    for (let j = 0; j < n; j++) {
                        let sum = X.data[X.offset + i + j * X.leadingDimension];
                        for (let k = 0; k < j; k++) {
                            sum = Complex.sub(sum, Complex.mul(X.data[X.offset + i + k * X.leadingDimension], getA(k, j)));
                        }
                        if (!unitDiagonal) {
                            sum = Complex.rdiv(sum, getA(j, j));
                        }
                        X.data[X.offset + i + j * X.leadingDimension] = sum;
                    }
                }
            } else {
                for (let i = 0; i < m; i++) {
                    for (let j = n - 1; j >= 0; j--) {
                        let sum = X.data[X.offset + i + j * X.leadingDimension];
                        for (let k = j + 1; k < n; k++) {
                            sum = Complex.sub(sum, Complex.mul(X.data[X.offset + i + k * X.leadingDimension], getA(k, j)));
                        }
                        if (!unitDiagonal) {
                            sum = Complex.rdiv(sum, getA(j, j));
                        }
                        X.data[X.offset + i + j * X.leadingDimension] = sum;
                    }
                }
            }
        }

        return X;
    };

    /**
     * Export table used by the interpreter/function registry.
     *
     * Keys mirror the static BLAS helper names. Values are callable function
     * objects and should remain behaviorally identical to the corresponding
     * static properties.
     */
    public static readonly functions: { [F in keyof BLAS]: Function } = {
        /* Level 1 BLAS: vector, O(n) operations */
        axpy: BLAS.axpy,
        scal: BLAS.scal,
        copy: BLAS.copy,
        dotu: BLAS.dotu,
        dotc: BLAS.dotc,
        nrm2sq: BLAS.nrm2sq,
        nrm2: BLAS.nrm2,
        /* Level 2 BLAS: matrix-vector, O(n²) operations */
        gemv: BLAS.gemv,
        trsv: BLAS.trsv,
        ger: BLAS.ger,
        geru: BLAS.geru,
        gerc: BLAS.gerc,
        gerc_nd: BLAS.gerc_nd,
        gerc_nd_direct: BLAS.gerc_nd_direct,
        /* Level 2 BLAS: band storage */
        /* Level 2 BLAS: packed storage */
        /* Level 3 BLAS: matrix-matrix, O(n³) operations */
        gemm_kernel: BLAS.gemm_kernel,
        gemm: BLAS.gemm,
        gemm_block: BLAS.gemm_block,
        trsm: BLAS.trsm,
    };
}

export type { ElementType };
export { BLAS };
export default { BLAS };

function copyNumericStorage(A: MatrixRef<ComplexType>): MatrixRef<ComplexType>;
function copyNumericStorage(A: VectorRef<ComplexType>): VectorRef<ComplexType>;
function copyNumericStorage(A: MatrixRef<ComplexType> | VectorRef<ComplexType>): MatrixRef<ComplexType> | VectorRef<ComplexType> {
    if ('rows' in A) return MatrixStorage.map(A, (value) => Complex.copy(value));
    return vectorRef(vectorMap(A, (value) => Complex.copy(value)));
}
