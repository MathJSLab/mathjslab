import { BLAS } from '../../src/BLAS';
import { Complex, type ComplexType } from '../../src/Complex';
// Frozen pre-migration implementation used only as a regression oracle.
// Row fixtures here are independent test data, never a production operand adapter.
const legacyGemmKernel = (A: ComplexType[][], B: ComplexType[][], R: ComplexType[][], ii: number, iMax: number, jj: number, jMax: number, kk: number, kMax: number): void => {
    for (let i = ii; i < iMax; i++) {
        const Ai = A[i];
        const Ri = R[i];
        for (let j = jj; j < jMax; j++) {
            let sum = Ri[j] ?? Complex.zero();
            for (let k = kk; k < kMax; k++) {
                Complex.mulAndSumTo(sum as ComplexType, Ai[k] as ComplexType, B[k][j] as ComplexType);
            }
            Ri[j] = sum;
        }
    }
};
export const legacyGemm = (alpha: ComplexType, A: ComplexType[][], m: number, k: number, B: ComplexType[][], n: number, beta: ComplexType, C: ComplexType[][], blockSize?: number): void => {
    // Quick return: if alpha == 0, scale C by beta and exit
    if (Complex.realIsZero(Complex.abs(alpha))) {
        for (let i = 0; i < m; i++) {
            const Ci = C[i];
            for (let j = 0; j < n; j++) {
                Ci[j] = Complex.mul(beta, Ci[j]);
            }
        }
        return;
    }
    // Step 1: scale C by beta if beta != 1
    if (!Complex.eq(beta, Complex.one())) {
        for (let i = 0; i < m; i++) {
            const Ci = C[i];
            for (let j = 0; j < n; j++) {
                Ci[j] = Complex.mul(beta, Ci[j]);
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
                    legacyGemmKernel(A, B, C, ii, iMax, jj, jMax, kk, kMax);
                }
            }
        }
    } else {
        // Small matrices: simple triple loop
        for (let i = 0; i < m; i++) {
            const Ai = A[i];
            const Ci = C[i];
            for (let j = 0; j < n; j++) {
                let sum = Complex.zero();
                for (let kk2 = 0; kk2 < k; kk2++) {
                    Complex.mulAndSumTo(sum as ComplexType, Ai[kk2] as ComplexType, B[kk2][j] as ComplexType);
                }
                Ci[j] = Complex.add(Ci[j] as ComplexType, Complex.mul(alpha, sum));
            }
        }
    }
};
