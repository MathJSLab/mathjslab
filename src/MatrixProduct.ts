import { BLAS } from './BLAS';
/** Matrix multiplication uses the canonical storage directly. */
export const matrixProduct = BLAS.gemm;
