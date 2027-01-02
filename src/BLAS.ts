import { type MatrixRef, type VectorRef, matrixRef, vectorRef, vectorMap } from './ArrayReference';
import { MatrixStorage } from './MatrixStorage';
import { Complex, ComplexType } from './Complex';
import { ComplexNumber } from './ComplexNumber';
import { type ElementType, MultiArray } from './MultiArray';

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

const MAX_SCRATCH_ELEMENTS = 65536;
let scratchARe = new Float64Array(0);
let scratchAIm = new Float64Array(0);
let scratchBRe = new Float64Array(0);
let scratchBIm = new Float64Array(0);
let scratchCRe = new Float64Array(0);
let scratchCIm = new Float64Array(0);
let scratchTouched = new Uint8Array(0);

const getScratchTouched = (size: number): Uint8Array => {
    if (scratchTouched.length < size) {
        scratchTouched = new Uint8Array(Math.max(size, scratchTouched.length * 2, 64));
    }
    return scratchTouched;
};

const getScratchA = (needed: number): [Float64Array<ArrayBuffer>, Float64Array<ArrayBuffer>] => {
    if (needed <= scratchARe.length) return [scratchARe, scratchAIm];
    const re = new Float64Array(needed);
    const im = new Float64Array(needed);
    if (needed <= MAX_SCRATCH_ELEMENTS) {
        scratchARe = re;
        scratchAIm = im;
    }
    return [re, im];
};

const getScratchB = (needed: number): [Float64Array<ArrayBuffer>, Float64Array<ArrayBuffer>] => {
    if (needed <= scratchBRe.length) return [scratchBRe, scratchBIm];
    const re = new Float64Array(needed);
    const im = new Float64Array(needed);
    if (needed <= MAX_SCRATCH_ELEMENTS) {
        scratchBRe = re;
        scratchBIm = im;
    }
    return [re, im];
};

const getScratchC = (needed: number): [Float64Array<ArrayBuffer>, Float64Array<ArrayBuffer>] => {
    if (needed <= scratchCRe.length) return [scratchCRe, scratchCIm];
    const re = new Float64Array(needed);
    const im = new Float64Array(needed);
    if (needed <= MAX_SCRATCH_ELEMENTS) {
        scratchCRe = re;
        scratchCIm = im;
    }
    return [re, im];
};

const isPlainComplexNumber = (value: unknown): value is ComplexNumber => typeof value === 'object' && value !== null && (value as { constructor?: unknown }).constructor === ComplexNumber;

const isZeroMagnitude = (re: number, im: number): boolean => (im === 0 ? re === 0 : Math.sqrt(re * re + im * im) === 0);

let divOutRe = 0;
let divOutIm = 0;

const complexDivUnboxed = (lRe: number, lIm: number, rRe: number, rIm: number): void => {
    if (rIm === 0) {
        if (Number.isFinite(rRe)) {
            divOutRe = lRe / rRe;
            divOutIm = rRe === 0 && lIm === 0 ? 0 : lIm / rRe;
            return;
        }
        if (Number.isNaN(rRe)) {
            divOutRe = NaN;
            divOutIm = 0;
            return;
        }
        if (Number.isFinite(lRe) && Number.isFinite(lIm)) {
            divOutRe = 0;
            divOutIm = 0;
            return;
        }
        divOutRe = NaN;
        divOutIm = lIm === 0 ? 0 : lIm / rRe;
        return;
    }
    const denom = rRe * rRe + rIm * rIm;
    if (Number.isFinite(denom)) {
        if (denom === 0) {
            divOutRe = lRe * Infinity;
            divOutIm = lIm === 0 ? 0 : lIm * Infinity;
            return;
        }
        divOutRe = (lRe * rRe + lIm * rIm) / denom;
        divOutIm = (lIm * rRe - lRe * rIm) / denom;
        return;
    }
    if (Number.isNaN(denom)) {
        divOutRe = (Number.isFinite(rRe) || Number.isNaN(rRe)) && (Number.isFinite(rIm) || Number.isNaN(rIm)) ? NaN : 0;
        divOutIm = 0;
        return;
    }
    divOutRe = Number.isFinite(lRe) && Number.isFinite(lIm) ? 0 : NaN;
    divOutIm = 0;
};

/**
 * Unbox a column-major submatrix block into dense Float64Array buffers.
 * Returns -1 if any entry is not a plain ComplexNumber, 1 if all real, 0 if complex.
 */
const unboxSubmatrix = (A: MatrixRef<ComplexType>, rowStart: number, colStart: number, rows: number, cols: number, dstRe: Float64Array, dstIm: Float64Array): number => {
    const data = A.data;
    const base = A.offset + rowStart;
    const ld = A.leadingDimension;
    let isReal = 1;
    for (let p = 0; p < cols; p++) {
        const col = base + (colStart + p) * ld;
        const dstBase = p * rows;
        for (let r = 0; r < rows; r++) {
            const v = data[col + r];
            if (!isPlainComplexNumber(v)) return -1;
            dstRe[dstBase + r] = v.re;
            dstIm[dstBase + r] = v.im;
            if (v.im !== 0) isReal = 0;
        }
    }
    return isReal;
};

/**
 * Unbox a contiguous column slice into Float64Array buffers.
 * Returns -1 if any entry is not a plain ComplexNumber, 1 if all real, 0 if complex.
 */
const unboxContiguousSlice = (data: ComplexType[], offset: number, length: number, dstRe: Float64Array, dstIm: Float64Array): number => {
    let isReal = 1;
    for (let i = 0; i < length; i++) {
        const v = data[offset + i];
        if (!isPlainComplexNumber(v)) return -1;
        dstRe[i] = v.re;
        dstIm[i] = v.im;
        if (v.im !== 0) isReal = 0;
    }
    return isReal;
};

/**
 * Unbox a strided VectorRef into dense Float64Array buffers.
 * Returns -1 if any entry is not a plain ComplexNumber, 1 if all real, 0 if complex.
 */
const unboxVector = (v: VectorRef<ComplexType>, dstRe: Float64Array, dstIm: Float64Array): number => {
    const data = v.data;
    const inc = v.increment;
    const len = v.length;
    let isReal = 1;
    for (let i = 0, p = v.offset; i < len; i++, p += inc) {
        const item = data[p];
        if (!isPlainComplexNumber(item)) return -1;
        dstRe[i] = item.re;
        dstIm[i] = item.im;
        if (item.im !== 0) isReal = 0;
    }
    return isReal;
};

/**
 * Unbox nullable column slice (for gemm_kernel / blocked gemm where empty slots default to 0).
 * Returns -1 if any non-nullish entry is not a plain ComplexNumber, 1 if all real, 0 if complex.
 */
const unboxNullableColumn = (data: ComplexType[], offset: number, length: number, dstRe: Float64Array, dstIm: Float64Array): number => {
    let isReal = 1;
    for (let i = 0; i < length; i++) {
        const v = data[offset + i];
        if (v == null) {
            dstRe[i] = 0;
            dstIm[i] = 0;
        } else if (isPlainComplexNumber(v)) {
            dstRe[i] = v.re;
            dstIm[i] = v.im;
            if (v.im !== 0) isReal = 0;
        } else {
            return -1;
        }
    }
    return isReal;
};

/** Real column-major matvec accumulation: cRe[0..m-1] += A(m x k) * bRe[0..k-1]. */
const accumRealColumn = (aRe: Float64Array, bRe: Float64Array, cRe: Float64Array, m: number, k: number): void => {
    for (let p = 0; p < k; p++) {
        const br = bRe[p];
        const aBase = p * m;
        for (let i = 0; i < m; i++) {
            cRe[i] += aRe[aBase + i] * br;
        }
    }
};

/** Real tiled column-major matvec accumulation for large m to keep cRe L1-resident. */
const accumRealColumnTiled = (aRe: Float64Array, bRe: Float64Array, cRe: Float64Array, m: number, k: number, tileM: number): void => {
    for (let ii = 0; ii < m; ii += tileM) {
        const iEnd = Math.min(ii + tileM, m);
        for (let p = 0; p < k; p++) {
            const br = bRe[p];
            const aBase = p * m;
            for (let i = ii; i < iEnd; i++) {
                cRe[i] += aRe[aBase + i] * br;
            }
        }
    }
};

/** Complex column-major matvec accumulation matching ComplexNumber.mulAndSumTo bit-for-bit. */
const accumComplexColumn = (aRe: Float64Array, aIm: Float64Array, bRe: Float64Array, bIm: Float64Array, cRe: Float64Array, cIm: Float64Array, m: number, k: number): void => {
    for (let p = 0; p < k; p++) {
        const br = bRe[p];
        const bi = bIm[p];
        const aBase = p * m;
        if (bi !== 0) {
            for (let i = 0; i < m; i++) {
                const ar = aRe[aBase + i];
                const ai = aIm[aBase + i];
                cRe[i] += ar * br - ai * bi;
                cIm[i] += ar * bi + ai * br;
            }
        } else {
            for (let i = 0; i < m; i++) {
                const ar = aRe[aBase + i];
                const ai = aIm[aBase + i];
                if (ai === 0 && cIm[i] === 0) {
                    cRe[i] += ar * br;
                } else {
                    cRe[i] += ar * br - ai * bi;
                    cIm[i] += ar * bi + ai * br;
                }
            }
        }
    }
};

const gemmGenericColumn = (alpha: ComplexType, A: MatrixRef<ComplexType>, B: MatrixRef<ComplexType>, C: MatrixRef<ComplexType>, m: number, k: number, j: number, blocked: boolean): void => {
    const aData = A.data;
    const aOff = A.offset;
    const aLd = A.leadingDimension;
    const bData = B.data;
    const bCol = B.offset + j * B.leadingDimension;
    const cData = C.data;
    const cCol = C.offset + j * C.leadingDimension;
    if (blocked) {
        for (let i = 0; i < m; i++) {
            const sum = (cData[cCol + i] ?? Complex.zero()) as ComplexType;
            const aRow = aOff + i;
            for (let p = 0; p < k; p++) {
                Complex.mulAndSumTo(sum, aData[aRow + p * aLd], bData[bCol + p]);
            }
            cData[cCol + i] = sum;
        }
    } else {
        for (let i = 0; i < m; i++) {
            const sum = Complex.zero();
            const aRow = aOff + i;
            for (let p = 0; p < k; p++) {
                Complex.mulAndSumTo(sum, aData[aRow + p * aLd], bData[bCol + p]);
            }
            cData[cCol + i] = Complex.add(cData[cCol + i], Complex.mul(alpha, sum));
        }
    }
};

const gemmScaleMatrixNumber = (beta: ComplexType, C: MatrixRef<ComplexType>, m: number, n: number): void => {
    const cData = C.data;
    const cOff = C.offset;
    const cLd = C.leadingDimension;
    if (isPlainComplexNumber(beta)) {
        const betaRe = beta.re;
        const betaIm = beta.im;
        if (betaIm === 0) {
            for (let j = 0; j < n; j++) {
                const cCol = cOff + j * cLd;
                for (let i = 0; i < m; i++) {
                    const cv = cData[cCol + i];
                    if (isPlainComplexNumber(cv)) {
                        cData[cCol + i] = cv.im === 0 ? new ComplexNumber(betaRe * cv.re, 0) : new ComplexNumber(betaRe * cv.re - betaIm * cv.im, betaRe * cv.im + betaIm * cv.re);
                    } else {
                        cData[cCol + i] = Complex.mul(beta, cv);
                    }
                }
            }
            return;
        }
        for (let j = 0; j < n; j++) {
            const cCol = cOff + j * cLd;
            for (let i = 0; i < m; i++) {
                const cv = cData[cCol + i];
                cData[cCol + i] = isPlainComplexNumber(cv) ? new ComplexNumber(betaRe * cv.re - betaIm * cv.im, betaRe * cv.im + betaIm * cv.re) : Complex.mul(beta, cv);
            }
        }
        return;
    }
    for (let j = 0; j < n; j++) {
        const cCol = cOff + j * cLd;
        for (let i = 0; i < m; i++) {
            cData[cCol + i] = Complex.mul(beta, cData[cCol + i]);
        }
    }
};

const gemmNumberBlocked = (
    alpha: ComplexType,
    A: MatrixRef<ComplexType>,
    B: MatrixRef<ComplexType>,
    C: MatrixRef<ComplexType>,
    aRe: Float64Array,
    aIm: Float64Array,
    aIsReal: boolean,
    m: number,
    k: number,
    n: number,
    tileM: number,
): void => {
    const [bRe, bIm] = getScratchB(k);
    const [cRe, cIm] = getScratchC(m);
    const bData = B.data;
    const bOff = B.offset;
    const bLd = B.leadingDimension;
    const cData = C.data;
    const cOff = C.offset;
    const cLd = C.leadingDimension;

    for (let j = 0; j < n; j++) {
        const bCol = bOff + j * bLd;
        const cCol = cOff + j * cLd;
        const bKind = unboxContiguousSlice(bData, bCol, k, bRe, bIm);
        const cKind = bKind >= 0 ? unboxNullableColumn(cData, cCol, m, cRe, cIm) : -1;
        if (cKind < 0) {
            gemmGenericColumn(alpha, A, B, C, m, k, j, true);
            continue;
        }
        if (aIsReal && bKind === 1 && cKind === 1) {
            if (m <= 128) accumRealColumn(aRe, bRe, cRe, m, k);
            else accumRealColumnTiled(aRe, bRe, cRe, m, k, tileM);
            for (let i = 0; i < m; i++) {
                let cell = cData[cCol + i] as ComplexNumber | undefined;
                if (cell == null) {
                    cell = new ComplexNumber(0, 0);
                    cData[cCol + i] = cell;
                }
                cell.re = cRe[i];
            }
        } else {
            accumComplexColumn(aRe, aIm, bRe, bIm, cRe, cIm, m, k);
            for (let i = 0; i < m; i++) {
                let cell = cData[cCol + i] as ComplexNumber | undefined;
                if (cell == null) {
                    cell = new ComplexNumber(0, 0);
                    cData[cCol + i] = cell;
                }
                cell.re = cRe[i];
                cell.im = cIm[i];
            }
        }
    }
};

const gemmNumberUnblocked = (
    alpha: ComplexNumber,
    A: MatrixRef<ComplexType>,
    B: MatrixRef<ComplexType>,
    C: MatrixRef<ComplexType>,
    aRe: Float64Array,
    aIm: Float64Array,
    aIsReal: boolean,
    m: number,
    k: number,
    n: number,
): void => {
    const [bRe, bIm] = getScratchB(k);
    const [cRe, cIm] = getScratchC(m);
    const bData = B.data;
    const bOff = B.offset;
    const bLd = B.leadingDimension;
    const cData = C.data;
    const cOff = C.offset;
    const cLd = C.leadingDimension;
    const alphaRe = alpha.re;
    const alphaIm = alpha.im;
    const alphaIsOne = alphaRe === 1 && alphaIm === 0;

    for (let j = 0; j < n; j++) {
        const bCol = bOff + j * bLd;
        const cCol = cOff + j * cLd;
        const bKind = unboxContiguousSlice(bData, bCol, k, bRe, bIm);
        if (bKind < 0) {
            gemmGenericColumn(alpha, A, B, C, m, k, j, false);
            continue;
        }
        if (aIsReal && bKind === 1) {
            cRe.fill(0, 0, m);
            accumRealColumn(aRe, bRe, cRe, m, k);
            if (alphaIsOne) {
                for (let i = 0; i < m; i++) {
                    const cv = cData[cCol + i];
                    cData[cCol + i] = isPlainComplexNumber(cv) ? new ComplexNumber(cv.re + cRe[i], cv.im + 0) : Complex.add(cv, new ComplexNumber(cRe[i], 0));
                }
            } else if (alphaIm === 0) {
                for (let i = 0; i < m; i++) {
                    const cv = cData[cCol + i];
                    const pRe = alphaRe * cRe[i];
                    cData[cCol + i] = isPlainComplexNumber(cv) ? new ComplexNumber(cv.re + pRe, cv.im + 0) : Complex.add(cv, new ComplexNumber(pRe, 0));
                }
            } else {
                for (let i = 0; i < m; i++) {
                    const cv = cData[cCol + i];
                    const sr = cRe[i];
                    const pRe = alphaRe * sr - alphaIm * 0;
                    const pIm = alphaRe * 0 + alphaIm * sr;
                    cData[cCol + i] = isPlainComplexNumber(cv) ? new ComplexNumber(cv.re + pRe, cv.im + pIm) : Complex.add(cv, new ComplexNumber(pRe, pIm));
                }
            }
        } else {
            cRe.fill(0, 0, m);
            cIm.fill(0, 0, m);
            accumComplexColumn(aRe, aIm, bRe, bIm, cRe, cIm, m, k);
            for (let i = 0; i < m; i++) {
                const cv = cData[cCol + i];
                const sr = cRe[i];
                const si = cIm[i];
                const pRe = alphaIm === 0 && si === 0 ? alphaRe * sr : alphaRe * sr - alphaIm * si;
                const pIm = alphaIm === 0 && si === 0 ? 0 : alphaRe * si + alphaIm * sr;
                cData[cCol + i] = isPlainComplexNumber(cv) ? new ComplexNumber(cv.re + pRe, cv.im + pIm) : Complex.add(cv, new ComplexNumber(pRe, pIm));
            }
        }
    }
};

const gercNdCore = (x: MultiArray, y: MultiArray, C: MultiArray, name: string, copyNew: boolean): void => {
    const m = MultiArray.linearLength(x);
    const n = MultiArray.linearLength(y);
    if (C.dimension[0] !== m || C.dimension[1] !== n) {
        throw new Error(`${name}: dimension mismatch (C is ${C.dimension[0]}x${C.dimension[1]}, x is ${m}, y is ${n})`);
    }
    const xArr = x.array as ComplexType[];
    const yArr = y.array as ComplexType[];
    const cArr = C.array as ComplexType[];
    if (Complex.engine === 'number') {
        for (let j = 0; j < n; j++) {
            const yj = yArr[j];
            const cCol = j * m;
            if (isPlainComplexNumber(yj)) {
                const yRe = yj.re;
                const yIm = yj.im;
                for (let i = 0; i < m; i++) {
                    const xi = xArr[i];
                    const cell = cArr[cCol + i];
                    if (isPlainComplexNumber(xi) && (!cell || isPlainComplexNumber(cell))) {
                        const xRe = xi.re;
                        const xIm = -xi.im;
                        const pRe = xIm === 0 && yIm === 0 ? xRe * yRe : xRe * yRe - xIm * yIm;
                        const pIm = xIm === 0 && yIm === 0 ? 0 : xRe * yIm + xIm * yRe;
                        cArr[cCol + i] = cell ? new ComplexNumber(cell.re + pRe, cell.im + pIm) : new ComplexNumber(pRe, pIm);
                    } else {
                        const prod = Complex.mul(Complex.conj(xi), yj);
                        cArr[cCol + i] = !cell ? (copyNew ? Complex.copy(prod) : prod) : Complex.add(cell, prod);
                    }
                }
            } else {
                for (let i = 0; i < m; i++) {
                    const prod = Complex.mul(Complex.conj(xArr[i]), yj);
                    cArr[cCol + i] = !cArr[cCol + i] ? (copyNew ? Complex.copy(prod) : prod) : Complex.add(cArr[cCol + i], prod);
                }
            }
        }
        MultiArray.setType(C);
        return;
    }
    const xConj = new Array<ComplexType>(m);
    for (let i = 0; i < m; i++) xConj[i] = Complex.conj(xArr[i]);
    for (let j = 0; j < n; j++) {
        const yj = yArr[j];
        const cCol = j * m;
        for (let i = 0; i < m; i++) {
            const prod = Complex.mul(xConj[i], yj);
            cArr[cCol + i] = !cArr[cCol + i] ? (copyNew ? Complex.copy(prod) : prod) : Complex.add(cArr[cCol + i], prod);
        }
    }
    MultiArray.setType(C);
};

const trsmLeftNumber = (A: MatrixRef<ComplexType>, xData: ComplexType[], m: number, n: number, upper: boolean, transA: 'N' | 'T' | 'C', unitDiagonal: boolean): boolean => {
    const aData = A.data;
    const aOff = A.offset;
    const aLd = A.leadingDimension;
    const [aRe, aIm] = getScratchA(m * m);
    let aIsReal = true;
    for (let i = 0; i < m; i++) {
        const kStart = upper ? (unitDiagonal ? i + 1 : i) : 0;
        const kEnd = upper ? m : unitDiagonal ? i : i + 1;
        const rowBase = i * m;
        for (let k = kStart; k < kEnd; k++) {
            const av = transA === 'N' ? aData[aOff + i + k * aLd] : aData[aOff + k + i * aLd];
            if (!isPlainComplexNumber(av)) return false;
            const ai = transA === 'C' ? -av.im : av.im;
            aRe[rowBase + k] = av.re;
            aIm[rowBase + k] = ai;
            if (ai !== 0) aIsReal = false;
        }
    }
    const [xRe, xIm] = getScratchC(m);
    for (let j = 0; j < n; j++) {
        const xCol = j * m;
        const colKind = unboxContiguousSlice(xData, xCol, m, xRe, xIm);
        if (colKind < 0) {
            for (let step = 0; step < m; step++) {
                const i = upper ? m - 1 - step : step;
                let sum = xData[xCol + i];
                const kStart = upper ? i + 1 : 0;
                const kEnd = upper ? m : i;
                for (let k = kStart; k < kEnd; k++) {
                    const aik = transA === 'N' ? aData[aOff + i + k * aLd] : transA === 'T' ? aData[aOff + k + i * aLd] : Complex.conj(aData[aOff + k + i * aLd]);
                    sum = Complex.sub(sum, Complex.mul(aik, xData[xCol + k]));
                }
                if (!unitDiagonal) {
                    const aii = transA === 'C' ? Complex.conj(aData[aOff + i + i * aLd]) : aData[aOff + i + i * aLd];
                    sum = Complex.rdiv(sum, aii);
                }
                xData[xCol + i] = sum;
            }
            continue;
        }
        if (aIsReal && colKind === 1) {
            for (let step = 0; step < m; step++) {
                if (step === 0 && unitDiagonal) continue;
                const i = upper ? m - 1 - step : step;
                const rowBase = i * m;
                let sRe = xRe[i];
                const kStart = upper ? i + 1 : 0;
                const kEnd = upper ? m : i;
                for (let k = kStart; k < kEnd; k++) {
                    sRe -= aRe[rowBase + k] * xRe[k];
                }
                if (!unitDiagonal) {
                    complexDivUnboxed(sRe, xIm[i], aRe[rowBase + i], 0);
                    xRe[i] = divOutRe;
                    xIm[i] = divOutIm;
                    xData[xCol + i] = new ComplexNumber(divOutRe, divOutIm);
                } else {
                    xRe[i] = sRe;
                    xData[xCol + i] = new ComplexNumber(sRe, xIm[i]);
                }
            }
        } else {
            for (let step = 0; step < m; step++) {
                if (step === 0 && unitDiagonal) continue;
                const i = upper ? m - 1 - step : step;
                const rowBase = i * m;
                let sRe = xRe[i];
                let sIm = xIm[i];
                const kStart = upper ? i + 1 : 0;
                const kEnd = upper ? m : i;
                for (let k = kStart; k < kEnd; k++) {
                    const ar = aRe[rowBase + k];
                    const ai = aIm[rowBase + k];
                    const xr = xRe[k];
                    const xi = xIm[k];
                    if (ai === 0 && xi === 0) {
                        sRe -= ar * xr;
                        sIm -= 0;
                    } else {
                        sRe -= ar * xr - ai * xi;
                        sIm -= ar * xi + ai * xr;
                    }
                }
                if (!unitDiagonal) {
                    complexDivUnboxed(sRe, sIm, aRe[rowBase + i], aIm[rowBase + i]);
                    sRe = divOutRe;
                    sIm = divOutIm;
                }
                xRe[i] = sRe;
                xIm[i] = sIm;
                xData[xCol + i] = new ComplexNumber(sRe, sIm);
            }
        }
    }
    return true;
};

const trsmRightNumber = (A: MatrixRef<ComplexType>, xData: ComplexType[], m: number, n: number, upper: boolean, transA: 'N' | 'T' | 'C', unitDiagonal: boolean): boolean => {
    const aData = A.data;
    const aOff = A.offset;
    const aLd = A.leadingDimension;
    const [aRe, aIm] = getScratchA(n * n);
    let aIsReal = true;
    for (let j = 0; j < n; j++) {
        const kStart = upper ? 0 : unitDiagonal ? j + 1 : j;
        const kEnd = upper ? (unitDiagonal ? j : j + 1) : n;
        const colBase = j * n;
        for (let k = kStart; k < kEnd; k++) {
            const av = transA === 'N' ? aData[aOff + k + j * aLd] : aData[aOff + j + k * aLd];
            if (!isPlainComplexNumber(av)) return false;
            const ai = transA === 'C' ? -av.im : av.im;
            aRe[colBase + k] = av.re;
            aIm[colBase + k] = ai;
            if (ai !== 0) aIsReal = false;
        }
    }
    const [xRe, xIm] = getScratchC(m * n);
    const xKind = unboxContiguousSlice(xData, 0, m * n, xRe, xIm);
    if (xKind < 0) return false;

    if (aIsReal && xKind === 1) {
        for (let step = 0; step < n; step++) {
            if (step === 0 && unitDiagonal) continue;
            const j = upper ? step : n - 1 - step;
            const xCol = j * m;
            const aCol = j * n;
            const kStart = upper ? 0 : j + 1;
            const kEnd = upper ? j : n;
            for (let k = kStart; k < kEnd; k++) {
                const akj = aRe[aCol + k];
                const kCol = k * m;
                for (let i = 0; i < m; i++) {
                    xRe[xCol + i] -= xRe[kCol + i] * akj;
                }
            }
            if (!unitDiagonal) {
                const diag = aRe[aCol + j];
                if (diag !== 0 && Number.isFinite(diag)) {
                    for (let i = 0; i < m; i++) {
                        const v = xRe[xCol + i] / diag;
                        const vIm = xIm[xCol + i] / diag;
                        xRe[xCol + i] = v;
                        xIm[xCol + i] = vIm;
                        xData[xCol + i] = new ComplexNumber(v, vIm);
                    }
                } else {
                    for (let i = 0; i < m; i++) {
                        complexDivUnboxed(xRe[xCol + i], xIm[xCol + i], diag, 0);
                        xRe[xCol + i] = divOutRe;
                        xIm[xCol + i] = divOutIm;
                        xData[xCol + i] = new ComplexNumber(divOutRe, divOutIm);
                    }
                }
            } else {
                for (let i = 0; i < m; i++) {
                    xData[xCol + i] = new ComplexNumber(xRe[xCol + i], xIm[xCol + i]);
                }
            }
        }
        return true;
    }

    for (let step = 0; step < n; step++) {
        if (step === 0 && unitDiagonal) continue;
        const j = upper ? step : n - 1 - step;
        const xCol = j * m;
        const aCol = j * n;
        const kStart = upper ? 0 : j + 1;
        const kEnd = upper ? j : n;
        for (let k = kStart; k < kEnd; k++) {
            const ar = aRe[aCol + k];
            const ai = aIm[aCol + k];
            const kCol = k * m;
            if (ai !== 0) {
                for (let i = 0; i < m; i++) {
                    const xr = xRe[kCol + i];
                    const xi = xIm[kCol + i];
                    xRe[xCol + i] -= xr * ar - xi * ai;
                    xIm[xCol + i] -= xr * ai + xi * ar;
                }
            } else {
                for (let i = 0; i < m; i++) {
                    const xr = xRe[kCol + i];
                    const xi = xIm[kCol + i];
                    if (xi === 0) {
                        xRe[xCol + i] -= xr * ar;
                        xIm[xCol + i] -= 0;
                    } else {
                        xRe[xCol + i] -= xr * ar - xi * ai;
                        xIm[xCol + i] -= xr * ai + xi * ar;
                    }
                }
            }
        }
        if (!unitDiagonal) {
            const dRe = aRe[aCol + j];
            const dIm = aIm[aCol + j];
            for (let i = 0; i < m; i++) {
                complexDivUnboxed(xRe[xCol + i], xIm[xCol + i], dRe, dIm);
                xRe[xCol + i] = divOutRe;
                xIm[xCol + i] = divOutIm;
                xData[xCol + i] = new ComplexNumber(divOutRe, divOutIm);
            }
        } else {
            for (let i = 0; i < m; i++) {
                xData[xCol + i] = new ComplexNumber(xRe[xCol + i], xIm[xCol + i]);
            }
        }
    }
    return true;
};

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
        const xData = X.data;
        const yData = Y.data;
        const xOff = X.offset;
        const yOff = Y.offset;
        const xLd = X.leadingDimension;
        const yLd = Y.leadingDimension;
        if (Complex.engine === 'number' && isPlainComplexNumber(alpha)) {
            const aRe = alpha.re;
            const aIm = alpha.im;
            for (let j = 0; j < n; j++) {
                const xCol = xOff + j * xLd;
                const yCol = yOff + j * yLd;
                if (aIm === 0) {
                    for (let i = 0; i < m; i++) {
                        const xv = xData[xCol + i];
                        const yv = yData[yCol + i];
                        if (isPlainComplexNumber(xv) && isPlainComplexNumber(yv)) {
                            const xIm = xv.im;
                            yData[yCol + i] =
                                xIm === 0 ? new ComplexNumber(yv.re + aRe * xv.re, yv.im + 0) : new ComplexNumber(yv.re + (aRe * xv.re - aIm * xIm), yv.im + (aRe * xIm + aIm * xv.re));
                        } else {
                            yData[yCol + i] = Complex.add(yv, Complex.mul(alpha, xv) as ComplexType) as ComplexType;
                        }
                    }
                } else {
                    for (let i = 0; i < m; i++) {
                        const xv = xData[xCol + i];
                        const yv = yData[yCol + i];
                        if (isPlainComplexNumber(xv) && isPlainComplexNumber(yv)) {
                            yData[yCol + i] = new ComplexNumber(yv.re + (aRe * xv.re - aIm * xv.im), yv.im + (aRe * xv.im + aIm * xv.re));
                        } else {
                            yData[yCol + i] = Complex.add(yv, Complex.mul(alpha, xv) as ComplexType) as ComplexType;
                        }
                    }
                }
            }
            return Y;
        }
        for (let j = 0; j < n; j++) {
            const xCol = xOff + j * xLd;
            const yCol = yOff + j * yLd;
            for (let i = 0; i < m; i++) {
                yData[yCol + i] = Complex.add(yData[yCol + i], Complex.mul(alpha, xData[xCol + i]) as ComplexType) as ComplexType;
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
        const len = x.length;
        const data = x.data;
        const inc = x.increment;
        let p = x.offset;
        if (Complex.engine === 'number' && isPlainComplexNumber(alpha)) {
            const aRe = alpha.re;
            const aIm = alpha.im;
            if (aIm === 0) {
                for (let i = 0; i < len; i++, p += inc) {
                    const xv = data[p];
                    data[p] = isPlainComplexNumber(xv)
                        ? xv.im === 0
                            ? new ComplexNumber(aRe * xv.re, 0)
                            : new ComplexNumber(aRe * xv.re - aIm * xv.im, aRe * xv.im + aIm * xv.re)
                        : Complex.mul(alpha, xv);
                }
            } else {
                for (let i = 0; i < len; i++, p += inc) {
                    const xv = data[p];
                    data[p] = isPlainComplexNumber(xv) ? new ComplexNumber(aRe * xv.re - aIm * xv.im, aRe * xv.im + aIm * xv.re) : Complex.mul(alpha, xv);
                }
            }
            return;
        }
        for (let i = 0; i < len; i++, p += inc) {
            data[p] = Complex.mul(alpha, data[p]);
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
        const xData = x.data;
        const yData = y.data;
        const xInc = x.increment;
        const yInc = y.increment;
        let px = x.offset;
        let py = y.offset;
        if (Complex.engine === 'number') {
            let sumRe = 0;
            let sumIm = 0;
            for (let i = 0; i < n; i++, px += xInc, py += yInc) {
                const xv = xData[px];
                const yv = yData[py];
                if (isPlainComplexNumber(xv) && isPlainComplexNumber(yv)) {
                    const xRe = xv.re;
                    const xIm = xv.im;
                    const yRe = yv.re;
                    const yIm = yv.im;
                    if (xIm === 0 && yIm === 0 && sumIm === 0) {
                        sumRe += xRe * yRe;
                    } else {
                        sumRe += xRe * yRe - xIm * yIm;
                        sumIm += xRe * yIm + xIm * yRe;
                    }
                } else {
                    const sum = new ComplexNumber(sumRe, sumIm) as ComplexType;
                    for (let k = i; k < n; k++, px += xInc, py += yInc) {
                        Complex.mulAndSumTo(sum, xData[px], yData[py]);
                    }
                    Complex.setNumberType(sum);
                    return sum;
                }
            }
            return new ComplexNumber(sumRe, sumIm);
        }
        const sum = Complex.zero();
        for (let i = 0; i < n; i++, px += xInc, py += yInc) {
            Complex.mulAndSumTo(sum, xData[px], yData[py]);
        }
        Complex.setNumberType(sum);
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
        const xData = x.data;
        const yData = y.data;
        const xInc = x.increment;
        const yInc = y.increment;
        let px = x.offset;
        let py = y.offset;
        if (Complex.engine === 'number') {
            let sumRe = 0;
            let sumIm = 0;
            for (let i = 0; i < n; i++, px += xInc, py += yInc) {
                const xv = xData[px];
                const yv = yData[py];
                if (isPlainComplexNumber(xv) && isPlainComplexNumber(yv)) {
                    const xRe = xv.re;
                    const xIm = -xv.im;
                    const yRe = yv.re;
                    const yIm = yv.im;
                    if (xIm === 0 && yIm === 0 && sumIm === 0) {
                        sumRe += xRe * yRe;
                    } else {
                        sumRe += xRe * yRe - xIm * yIm;
                        sumIm += xRe * yIm + xIm * yRe;
                    }
                } else {
                    const sum = new ComplexNumber(sumRe, sumIm) as ComplexType;
                    for (let k = i; k < n; k++, px += xInc, py += yInc) {
                        Complex.mulAndSumTo(sum, Complex.conj(xData[px]), yData[py]);
                    }
                    Complex.setNumberType(sum);
                    return sum;
                }
            }
            return new ComplexNumber(sumRe, sumIm);
        }
        const sum = Complex.zero();
        for (let i = 0; i < n; i++, px += xInc, py += yInc) {
            Complex.mulAndSumTo(sum, Complex.conj(xData[px]), yData[py]);
        }
        Complex.setNumberType(sum);
        return sum;
    };

    /**
     * Return the squared Euclidean norm of a vector slice.
     * Result is returned as a ComplexType whose imaginary part is zero (real value).
     *
     * Equivalent (conceptually) to (ZNRM2(x))^2 but computed directly.
     *
     * @param x Complex vector
     * @returns ComplexType representing the real value sum_i |x[i]|^2
     */
    public static readonly nrm2sq = (x: VectorRef<ComplexType>): ComplexType => {
        const len = x.length;
        const data = x.data;
        const inc = x.increment;
        let p = x.offset;
        if (Complex.engine === 'number') {
            let sumRe = 0;
            let sumIm = 0;
            for (let i = 0; i < len; i++, p += inc) {
                const v = data[p];
                if (isPlainComplexNumber(v)) {
                    const re = v.re;
                    const im = v.im;
                    if (im === 0 && sumIm === 0) {
                        sumRe += re * re;
                    } else {
                        const cIm = -im;
                        sumRe += re * re - im * cIm;
                        sumIm += re * cIm + im * re;
                    }
                } else {
                    const s = new ComplexNumber(sumRe, sumIm) as ComplexType;
                    for (let k = i; k < len; k++, p += inc) {
                        const vk = data[p];
                        Complex.mulAndSumTo(s, vk, Complex.conj(vk));
                    }
                    return Complex.create(s.re);
                }
            }
            return new ComplexNumber(sumRe, 0);
        }
        const s = Complex.zero();
        for (let i = 0; i < len; i++, p += inc) {
            const v = data[p];
            Complex.mulAndSumTo(s, v, Complex.conj(v));
        }
        return Complex.create(s.re);
    };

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
        const len = x.length;
        const data = x.data;
        const inc = x.increment;
        let p = x.offset;
        if (Complex.engine === 'number') {
            let scale = 0;
            let sumsq = 1;
            let hasInf = false;
            for (let i = 0; i < len; i++, p += inc) {
                const xi = data[p];
                if (!isPlainComplexNumber(xi)) {
                    let gScale = Complex.create(scale);
                    let gSumsq = Complex.create(sumsq);
                    let gHasInf = hasInf;
                    for (let k = i; k < len; k++, p += inc) {
                        const xk = data[p];
                        if (Complex.realIsNaN(xk) || Complex.imagIsNaN(xk)) return Complex.NaN_0();
                        if (!Complex.realIsFinite(xk) || !Complex.imagIsFinite(xk)) {
                            gHasInf = true;
                            continue;
                        }
                        const re = Complex.abs(Complex.real(xk));
                        const im = Complex.abs(Complex.imag(xk));
                        if (Complex.toBoolean(Complex.ne(re, Complex.zero()))) {
                            if (Complex.toBoolean(Complex.lt(gScale, re))) {
                                const r = Complex.rdiv(gScale, re);
                                gSumsq = Complex.add(Complex.one(), Complex.mul(gSumsq, Complex.mul(r, r))) as ComplexType;
                                gScale = re;
                            } else {
                                const r = Complex.rdiv(re, gScale);
                                gSumsq = Complex.add(gSumsq, Complex.mul(r, r)) as ComplexType;
                            }
                        }
                        if (Complex.toBoolean(Complex.ne(im, Complex.zero()))) {
                            if (Complex.toBoolean(Complex.lt(gScale, im))) {
                                const r = Complex.rdiv(gScale, im);
                                gSumsq = Complex.add(Complex.one(), Complex.mul(gSumsq, Complex.mul(r, r))) as ComplexType;
                                gScale = im;
                            } else {
                                const r = Complex.rdiv(im, gScale);
                                gSumsq = Complex.add(gSumsq, Complex.mul(r, r)) as ComplexType;
                            }
                        }
                    }
                    if (gHasInf) return Complex.inf_0();
                    return Complex.toBoolean(Complex.eq(gScale, Complex.zero())) ? Complex.zero() : (Complex.mul(gScale, Complex.sqrt(gSumsq)) as ComplexType);
                }
                const re = Math.abs(xi.re);
                const im = Math.abs(xi.im);
                if (Number.isNaN(re) || Number.isNaN(im)) return new ComplexNumber(NaN, 0);
                if (re === Infinity || im === Infinity) {
                    hasInf = true;
                    continue;
                }
                if (re !== 0) {
                    if (scale < re) {
                        const r = scale / re;
                        sumsq = 1 + sumsq * (r * r);
                        scale = re;
                    } else {
                        const r = re / scale;
                        sumsq += r * r;
                    }
                }
                if (im !== 0) {
                    if (scale < im) {
                        const r = scale / im;
                        sumsq = 1 + sumsq * (r * r);
                        scale = im;
                    } else {
                        const r = im / scale;
                        sumsq += r * r;
                    }
                }
            }
            if (hasInf) return new ComplexNumber(Infinity, 0);
            return scale === 0 ? new ComplexNumber(0, 0) : new ComplexNumber(scale * Math.sqrt(sumsq), 0);
        }

        let scale = Complex.zero();
        let sumsq = Complex.one();
        let hasInf = false;
        for (let i = 0; i < len; i++, p += inc) {
            const xi = data[p];
            if (Complex.realIsNaN(xi) || Complex.imagIsNaN(xi)) return Complex.NaN_0();
            if (!Complex.realIsFinite(xi) || !Complex.imagIsFinite(xi)) {
                hasInf = true;
                continue;
            }
            const re = Complex.abs(Complex.real(xi));
            const im = Complex.abs(Complex.imag(xi));
            if (Complex.toBoolean(Complex.ne(re, Complex.zero()))) {
                if (Complex.toBoolean(Complex.lt(scale, re))) {
                    const r = Complex.rdiv(scale, re);
                    sumsq = Complex.add(Complex.one(), Complex.mul(sumsq, Complex.mul(r, r))) as ComplexType;
                    scale = re;
                } else {
                    const r = Complex.rdiv(re, scale);
                    sumsq = Complex.add(sumsq, Complex.mul(r, r)) as ComplexType;
                }
            }
            if (Complex.toBoolean(Complex.ne(im, Complex.zero()))) {
                if (Complex.toBoolean(Complex.lt(scale, im))) {
                    const r = Complex.rdiv(scale, im);
                    sumsq = Complex.add(Complex.one(), Complex.mul(sumsq, Complex.mul(r, r))) as ComplexType;
                    scale = im;
                } else {
                    const r = Complex.rdiv(im, scale);
                    sumsq = Complex.add(sumsq, Complex.mul(r, r)) as ComplexType;
                }
            }
        }
        if (hasInf) return Complex.inf_0();
        return Complex.toBoolean(Complex.eq(scale, Complex.zero())) ? Complex.zero() : (Complex.mul(scale, Complex.sqrt(sumsq)) as ComplexType);
    };

    /**
     * =============================================
     * Level 2 BLAS: matrix-vector, O(n²) operations
     * =============================================
     */

    /**
     * Complex general matrix-vector multiplication (ZGEMV).
     *
     * Computes:
     *      y := alpha * op(A) * x + beta * y
     *
     * @param A     Matrix descriptor
     * @param x     Input vector
     * @param y     In/out vector
     * @param alpha Scalar multiplier for op(A)*x
     * @param beta  Scalar multiplier for y
     * @param trans Operation selector ('N', 'T', or 'C')
     */
    public static readonly gemv = (
        A: MatrixRef<ComplexType>,
        x: VectorRef<ComplexType>,
        y: VectorRef<ComplexType>,
        alpha: ComplexType,
        beta: ComplexType,
        trans: 'N' | 'T' | 'C' = 'N',
    ): void => {
        const m = A.rows;
        const n = A.columns;
        const lenY = trans === 'N' ? m : n;
        const lenDot = trans === 'N' ? n : m;
        const aData = A.data;
        const aOff = A.offset;
        const aLd = A.leadingDimension;
        const xData = x.data;
        const xOff = x.offset;
        const xInc = x.increment;
        const yData = y.data;
        const yOff = y.offset;
        const yInc = y.increment;

        if (Complex.engine === 'number' && isPlainComplexNumber(alpha) && isPlainComplexNumber(beta)) {
            const alphaRe = alpha.re;
            const alphaIm = alpha.im;
            const betaRe = beta.re;
            const betaIm = beta.im;
            const betaZero = betaRe === 0 && betaIm === 0;
            const betaOne = betaRe === 1 && betaIm === 0;
            const [xReBuf, xImBuf] = getScratchB(lenDot);
            const xKind = unboxVector(x, xReBuf, xImBuf);
            if (xKind >= 0) {
                const [accRe, accIm] = getScratchC(lenY);
                let allPlain = true;
                if (trans === 'N') {
                    accRe.fill(0, 0, m);
                    accIm.fill(0, 0, m);
                    let accIsReal = true;
                    for (let j = 0; j < n; j++) {
                        const xRe = xReBuf[j];
                        const xIm = xImBuf[j];
                        const aCol = aOff + j * aLd;
                        if (xIm === 0 && accIsReal) {
                            for (let i = 0; i < m; i++) {
                                const aij = aData[aCol + i];
                                if (!isPlainComplexNumber(aij)) {
                                    allPlain = false;
                                    break;
                                }
                                if (aij.im === 0) {
                                    accRe[i] += aij.re * xRe;
                                } else {
                                    accRe[i] += aij.re * xRe - aij.im * xIm;
                                    accIm[i] += aij.re * xIm + aij.im * xRe;
                                    if (accIm[i] !== 0) accIsReal = false;
                                }
                            }
                        } else if (xIm !== 0) {
                            for (let i = 0; i < m; i++) {
                                const aij = aData[aCol + i];
                                if (!isPlainComplexNumber(aij)) {
                                    allPlain = false;
                                    break;
                                }
                                accRe[i] += aij.re * xRe - aij.im * xIm;
                                accIm[i] += aij.re * xIm + aij.im * xRe;
                            }
                            accIsReal = false;
                        } else {
                            for (let i = 0; i < m; i++) {
                                const aij = aData[aCol + i];
                                if (!isPlainComplexNumber(aij)) {
                                    allPlain = false;
                                    break;
                                }
                                if (aij.im === 0 && accIm[i] === 0) {
                                    accRe[i] += aij.re * xRe;
                                } else {
                                    accRe[i] += aij.re * xRe - aij.im * xIm;
                                    accIm[i] += aij.re * xIm + aij.im * xRe;
                                }
                            }
                        }
                        if (!allPlain) break;
                    }
                } else {
                    const conjA = trans === 'C';
                    for (let i = 0; i < n; i++) {
                        const aCol = aOff + i * aLd;
                        let sRe = 0;
                        let sIm = 0;
                        for (let j = 0; j < m; j++) {
                            const aji = aData[aCol + j];
                            if (!isPlainComplexNumber(aji)) {
                                allPlain = false;
                                break;
                            }
                            const aRe = aji.re;
                            const aIm = conjA ? -aji.im : aji.im;
                            const xRe = xReBuf[j];
                            const xIm = xImBuf[j];
                            if (aIm === 0 && xIm === 0 && sIm === 0) {
                                sRe += aRe * xRe;
                            } else {
                                sRe += aRe * xRe - aIm * xIm;
                                sIm += aRe * xIm + aIm * xRe;
                            }
                        }
                        if (!allPlain) break;
                        accRe[i] = sRe;
                        accIm[i] = sIm;
                    }
                }
                if (allPlain) {
                    for (let i = 0, py = yOff; i < lenY; i++, py += yInc) {
                        let yRe = 0;
                        let yIm = 0;
                        if (!betaZero) {
                            const yi = yData[py];
                            if (!isPlainComplexNumber(yi)) {
                                const scaledY = betaOne ? yi : Complex.mul(beta, yi);
                                yData[py] = Complex.add(scaledY, Complex.mul(alpha, new ComplexNumber(accRe[i], accIm[i])));
                                continue;
                            }
                            if (betaOne) {
                                yRe = yi.re;
                                yIm = yi.im;
                            } else if (betaIm === 0 && yi.im === 0) {
                                yRe = betaRe * yi.re;
                            } else {
                                yRe = betaRe * yi.re - betaIm * yi.im;
                                yIm = betaRe * yi.im + betaIm * yi.re;
                            }
                        }
                        const sRe = accRe[i];
                        const sIm = accIm[i];
                        yData[py] =
                            alphaIm === 0 && sIm === 0 && yIm === 0
                                ? new ComplexNumber(yRe + alphaRe * sRe, 0)
                                : new ComplexNumber(yRe + (alphaRe * sRe - alphaIm * sIm), yIm + (alphaRe * sIm + alphaIm * sRe));
                    }
                    return;
                }
            }
        }

        const betaIsZero = Complex.realIsZero(beta) && Complex.imagIsZero(beta);
        const betaIsOne = !betaIsZero && Complex.realEquals(beta, 1) && Complex.imagIsZero(beta);

        for (let i = 0, py = yOff; i < lenY; i++, py += yInc) {
            yData[py] = betaIsZero ? Complex.zero() : betaIsOne ? Complex.copy(yData[py]) : Complex.mul(beta, yData[py]);
        }
        if (trans === 'N') {
            const acc = new Array<ComplexType>(lenY);
            for (let i = 0; i < lenY; i++) acc[i] = Complex.zero();
            for (let j = 0; j < lenDot; j++) {
                const xj = xData[xOff + j * xInc];
                const aCol = aOff + j * aLd;
                for (let i = 0; i < lenY; i++) {
                    Complex.mulAndSumTo(acc[i], aData[aCol + i], xj);
                }
            }
            for (let i = 0, py = yOff; i < lenY; i++, py += yInc) {
                Complex.mulAndSumTo(yData[py], alpha, acc[i]);
                Complex.setNumberType(yData[py]);
            }
        } else {
            const conjA = trans === 'C';
            for (let i = 0, py = yOff; i < lenY; i++, py += yInc) {
                const acc = Complex.zero();
                const aCol = aOff + i * aLd;
                for (let j = 0; j < lenDot; j++) {
                    const aij = conjA ? Complex.conj(aData[aCol + j]) : aData[aCol + j];
                    Complex.mulAndSumTo(acc, aij, xData[xOff + j * xInc]);
                }
                Complex.mulAndSumTo(yData[py], alpha, acc);
                Complex.setNumberType(yData[py]);
            }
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
        const bData = new Array<ComplexType>(n);
        const xData = x.data;
        for (let i = 0, p = x.offset; i < n; i++, p += x.increment) {
            bData[i] = xData[p];
        }
        const X = BLAS.trsm(A, matrixRef(bData, n, 1), { side: 'left', ...opts });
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
        const m = A.rows;
        const n = A.columns;
        const aData = A.data;
        const aOff = A.offset;
        const aLd = A.leadingDimension;
        const xData = x.data;
        const xOff = x.offset;
        const xInc = x.increment;
        const yData = y.data;
        const yOff = y.offset;
        const yInc = y.increment;

        if (Complex.engine === 'number' && isPlainComplexNumber(alpha)) {
            const aRe = alpha.re;
            const aIm = alpha.im;
            if (isZeroMagnitude(aRe, aIm)) return;
            const [axRe, axIm] = getScratchB(m);
            let axAllPlain = true;
            let axIsReal = true;
            for (let i = 0, px = xOff; i < m; i++, px += xInc) {
                const xi = xData[px];
                if (!isPlainComplexNumber(xi)) {
                    axAllPlain = false;
                    break;
                }
                if (aIm === 0 && xi.im === 0) {
                    axRe[i] = aRe * xi.re;
                    axIm[i] = 0;
                } else {
                    axRe[i] = aRe * xi.re - aIm * xi.im;
                    axIm[i] = aRe * xi.im + aIm * xi.re;
                    if (axIm[i] !== 0) axIsReal = false;
                }
            }
            if (axAllPlain) {
                for (let j = 0, py = yOff; j < n; j++, py += yInc) {
                    const yj = yData[py];
                    const aCol = aOff + j * aLd;
                    if (!isPlainComplexNumber(yj)) {
                        const yjConj = Complex.conj(yj);
                        for (let i = 0; i < m; i++) {
                            Complex.mulAndSumTo(aData[aCol + i], Complex.mul(alpha, xData[xOff + i * xInc]), yjConj);
                        }
                        continue;
                    }
                    const yRe = yj.re;
                    const yIm = -yj.im;
                    if (yIm === 0 && axIsReal) {
                        for (let i = 0; i < m; i++) {
                            const cell = aData[aCol + i];
                            if (isPlainComplexNumber(cell)) {
                                if (cell.im === 0) {
                                    cell.re += axRe[i] * yRe;
                                } else {
                                    cell.re += axRe[i] * yRe - axIm[i] * yIm;
                                    cell.im += axRe[i] * yIm + axIm[i] * yRe;
                                }
                            } else {
                                Complex.mulAndSumTo(cell, new ComplexNumber(axRe[i], axIm[i]), new ComplexNumber(yRe, yIm));
                            }
                        }
                    } else {
                        for (let i = 0; i < m; i++) {
                            const cell = aData[aCol + i];
                            const xr = axRe[i];
                            const xi = axIm[i];
                            if (isPlainComplexNumber(cell)) {
                                if (xi === 0 && yIm === 0 && cell.im === 0) {
                                    cell.re += xr * yRe;
                                } else {
                                    cell.re += xr * yRe - xi * yIm;
                                    cell.im += xr * yIm + xi * yRe;
                                }
                            } else {
                                Complex.mulAndSumTo(cell, new ComplexNumber(xr, xi), new ComplexNumber(yRe, yIm));
                            }
                        }
                    }
                }
                return;
            }
        }

        if (Complex.realIsZero(Complex.abs(alpha))) return;
        const alphaX = new Array<ComplexType>(m);
        for (let i = 0, px = xOff; i < m; i++, px += xInc) alphaX[i] = Complex.mul(alpha, xData[px]);
        for (let j = 0, py = yOff; j < n; j++, py += yInc) {
            const yjConj = Complex.conj(yData[py]);
            const aCol = aOff + j * aLd;
            for (let i = 0; i < m; i++) {
                Complex.mulAndSumTo(aData[aCol + i], alphaX[i], yjConj);
            }
        }
    };

    /**
     * Rank-1 update (no conjugation):
     *   C[i][j] += alpha * x[i] * y[j]
     *
     * This corresponds to BLAS GERU.
     */
    public static readonly geru = (x: VectorRef<ComplexType>, y: VectorRef<ComplexType>, alpha: ComplexType, C: MatrixRef<ComplexType>): void => {
        const m = x.length;
        const n = y.length;
        const xData = x.data;
        const xOff = x.offset;
        const xInc = x.increment;
        const yData = y.data;
        const yOff = y.offset;
        const yInc = y.increment;
        const cData = C.data;
        const cOff = C.offset;
        const cLd = C.leadingDimension;

        if (Complex.engine === 'number' && isPlainComplexNumber(alpha)) {
            const aRe = alpha.re;
            const aIm = alpha.im;
            if (isZeroMagnitude(aRe, aIm)) return;
            const [xReBuf, xImBuf] = getScratchB(m);
            const xKind = unboxVector(x, xReBuf, xImBuf);
            if (xKind >= 0) {
                for (let j = 0, py = yOff; j < n; j++, py += yInc) {
                    const yj = yData[py];
                    const cCol = cOff + j * cLd;
                    if (!isPlainComplexNumber(yj)) {
                        for (let i = 0; i < m; i++) Complex.mulAndSumTo(cData[cCol + i], alpha, Complex.mul(xData[xOff + i * xInc], yj));
                        continue;
                    }
                    const yRe = yj.re;
                    const yIm = yj.im;
                    if (aIm === 0 && xKind === 1 && yIm === 0) {
                        for (let i = 0; i < m; i++) {
                            const cell = cData[cCol + i];
                            const pRe = xReBuf[i] * yRe;
                            if (isPlainComplexNumber(cell)) {
                                if (cell.im === 0) cell.re += aRe * pRe;
                                else {
                                    cell.re += aRe * pRe - aIm * 0;
                                    cell.im += aRe * 0 + aIm * pRe;
                                }
                            } else {
                                Complex.mulAndSumTo(cell, alpha, new ComplexNumber(pRe, 0));
                            }
                        }
                    } else {
                        for (let i = 0; i < m; i++) {
                            const cell = cData[cCol + i];
                            const xr = xReBuf[i];
                            const xi = xImBuf[i];
                            const pRe = xi === 0 && yIm === 0 ? xr * yRe : xr * yRe - xi * yIm;
                            const pIm = xi === 0 && yIm === 0 ? 0 : xr * yIm + xi * yRe;
                            if (isPlainComplexNumber(cell)) {
                                if (aIm === 0 && pIm === 0 && cell.im === 0) cell.re += aRe * pRe;
                                else {
                                    cell.re += aRe * pRe - aIm * pIm;
                                    cell.im += aRe * pIm + aIm * pRe;
                                }
                            } else {
                                Complex.mulAndSumTo(cell, alpha, new ComplexNumber(pRe, pIm));
                            }
                        }
                    }
                }
                return;
            }
        }

        if (Complex.realIsZero(Complex.abs(alpha))) return;
        for (let j = 0, py = yOff; j < n; j++, py += yInc) {
            const yj = yData[py];
            const cCol = cOff + j * cLd;
            for (let i = 0, px = xOff; i < m; i++, px += xInc) {
                Complex.mulAndSumTo(cData[cCol + i], alpha, Complex.mul(xData[px], yj));
            }
        }
    };

    /**
     * Complex rank-1 update with conjugation on `y`
     * > > `C := C + alpha * x * y^H`
     *
     * @param x Borrowed vector with length `m`.
     * @param y Borrowed vector with length `n`.
     * @param alpha Complex scalar multiplier.
     * @param C Column-major matrix descriptor [`m x n`] (complex).
     */
    public static readonly gerc = (x: VectorRef<ComplexType>, y: VectorRef<ComplexType>, alpha: ComplexType, C: MatrixRef<ComplexType>): void => {
        const m = x.length;
        const n = y.length;
        const xData = x.data;
        const xOff = x.offset;
        const xInc = x.increment;
        const yData = y.data;
        const yOff = y.offset;
        const yInc = y.increment;
        const cData = C.data;
        const cOff = C.offset;
        const cLd = C.leadingDimension;

        if (Complex.engine === 'number' && isPlainComplexNumber(alpha)) {
            const aRe = alpha.re;
            const aIm = alpha.im;
            const [xReBuf, xImBuf] = getScratchB(m);
            const xKind = unboxVector(x, xReBuf, xImBuf);
            if (xKind >= 0) {
                for (let j = 0, py = yOff; j < n; j++, py += yInc) {
                    const yj = yData[py];
                    const cCol = cOff + j * cLd;
                    if (!isPlainComplexNumber(yj)) {
                        const yjConj = Complex.conj(yj);
                        for (let i = 0; i < m; i++) {
                            cData[cCol + i] = Complex.add(cData[cCol + i], Complex.mul(alpha, Complex.mul(xData[xOff + i * xInc], yjConj)));
                        }
                        continue;
                    }
                    const yRe = yj.re;
                    const yIm = -yj.im;
                    if (aIm === 0 && xKind === 1 && yIm === 0) {
                        for (let i = 0; i < m; i++) {
                            const cell = cData[cCol + i];
                            const sRe = aRe * (xReBuf[i] * yRe);
                            cData[cCol + i] = isPlainComplexNumber(cell) ? new ComplexNumber(cell.re + sRe, cell.im + 0) : Complex.add(cell, new ComplexNumber(sRe, 0));
                        }
                    } else {
                        for (let i = 0; i < m; i++) {
                            const cell = cData[cCol + i];
                            const xr = xReBuf[i];
                            const xi = xImBuf[i];
                            const pRe = xi === 0 && yIm === 0 ? xr * yRe : xr * yRe - xi * yIm;
                            const pIm = xi === 0 && yIm === 0 ? 0 : xr * yIm + xi * yRe;
                            const sRe = aIm === 0 && pIm === 0 ? aRe * pRe : aRe * pRe - aIm * pIm;
                            const sIm = aIm === 0 && pIm === 0 ? 0 : aRe * pIm + aIm * pRe;
                            cData[cCol + i] = isPlainComplexNumber(cell) ? new ComplexNumber(cell.re + sRe, cell.im + sIm) : Complex.add(cell, new ComplexNumber(sRe, sIm));
                        }
                    }
                }
                return;
            }
        }

        for (let j = 0, py = yOff; j < n; j++, py += yInc) {
            const yjConj = Complex.conj(yData[py]);
            const cCol = cOff + j * cLd;
            for (let i = 0, px = xOff; i < m; i++, px += xInc) {
                cData[cCol + i] = Complex.add(cData[cCol + i], Complex.mul(alpha, Complex.mul(xData[px], yjConj)));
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
    public static readonly gerc_nd = (x: MultiArray, y: MultiArray, C: MultiArray): void => gercNdCore(x, y, C, 'BLAS.gerc_nd', true);

    /**
     * ND-aware, direct:
     * > > `C := C + conj(x) * y^H`
     * Notes:
     * - No flattening/copying; uses canonical column-major linear indexing directly
     * - `x` and `y` can be slices from higher-dim MultiArrays
     * @param x 1D `MultiArray` (vector)
     * @param y 1D `MultiArray` (vector)
     * @param C 2D `MultiArray` [`m x n`]
     */
    public static readonly gerc_nd_direct = (x: MultiArray, y: MultiArray, C: MultiArray): void => gercNdCore(x, y, C, 'BLAS.gerc_nd_direct', false);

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
        const rows = iMax - ii;
        const inner = kMax - kk;
        if (rows <= 0 || jj >= jMax || inner <= 0) return;

        const aData = A.data;
        const aOff = A.offset;
        const aLd = A.leadingDimension;
        const bData = B.data;
        const bOff = B.offset;
        const bLd = B.leadingDimension;
        const rData = R.data;
        const rOff = R.offset;
        const rLd = R.leadingDimension;

        if (Complex.engine === 'number') {
            const [aRe, aIm] = getScratchA(rows * inner);
            const aKind = unboxSubmatrix(A, ii, kk, rows, inner, aRe, aIm);
            if (aKind >= 0) {
                const [bRe, bIm] = getScratchB(inner);
                const [cRe, cIm] = getScratchC(rows);
                for (let j = jj; j < jMax; j++) {
                    const bCol = bOff + kk + j * bLd;
                    const rCol = rOff + ii + j * rLd;
                    const bKind = unboxContiguousSlice(bData, bCol, inner, bRe, bIm);
                    const cKind = bKind >= 0 ? unboxNullableColumn(rData, rCol, rows, cRe, cIm) : -1;
                    if (cKind < 0) {
                        for (let i = ii; i < iMax; i++) {
                            const sum = (rData[rOff + i + j * rLd] ?? Complex.zero()) as ComplexType;
                            const aRow = aOff + i;
                            for (let k = kk; k < kMax; k++) {
                                Complex.mulAndSumTo(sum, aData[aRow + k * aLd], bData[bOff + k + j * bLd]);
                            }
                            rData[rOff + i + j * rLd] = sum;
                        }
                        continue;
                    }
                    if (aKind === 1 && bKind === 1 && cKind === 1) {
                        accumRealColumn(aRe, bRe, cRe, rows, inner);
                        for (let r = 0; r < rows; r++) {
                            let cell = rData[rCol + r] as ComplexNumber | undefined;
                            if (cell == null) {
                                cell = new ComplexNumber(0, 0);
                                rData[rCol + r] = cell;
                            }
                            cell.re = cRe[r];
                        }
                    } else {
                        accumComplexColumn(aRe, aIm, bRe, bIm, cRe, cIm, rows, inner);
                        for (let r = 0; r < rows; r++) {
                            let cell = rData[rCol + r] as ComplexNumber | undefined;
                            if (cell == null) {
                                cell = new ComplexNumber(0, 0);
                                rData[rCol + r] = cell;
                            }
                            cell.re = cRe[r];
                            cell.im = cIm[r];
                        }
                    }
                }
                return;
            }
        }

        for (let j = jj; j < jMax; j++) {
            const bCol = bOff + j * bLd;
            const rCol = rOff + j * rLd;
            for (let i = ii; i < iMax; i++) {
                const sum = (rData[rCol + i] ?? Complex.zero()) as ComplexType;
                const aRow = aOff + i;
                for (let k = kk; k < kMax; k++) {
                    Complex.mulAndSumTo(sum, aData[aRow + k * aLd], bData[bCol + k]);
                }
                rData[rCol + i] = sum;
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
        const m = A.rows;
        const k = A.columns;
        const n = B.columns;

        if (Complex.engine === 'number' && isPlainComplexNumber(alpha)) {
            if (isZeroMagnitude(alpha.re, alpha.im)) {
                gemmScaleMatrixNumber(beta, C, m, n);
                return;
            }
            if (m === 0 || n === 0) return;

            // Step 1 preserves legacy branch behavior locked by MatrixProduct.spec.ts:
            // when alpha != 0, C is not pre-scaled by beta, and the blocked path
            // accumulates via gemm_kernel without alpha scaling while preserving C[i,j].type.
            const useBlocking = m * k * n > BLAS.settings.blockThreshold;
            if (useBlocking && k === 0) return;

            const [aRe, aIm] = getScratchA(m * k);
            const aKind = unboxSubmatrix(A, 0, 0, m, k, aRe, aIm);
            if (aKind >= 0) {
                if (useBlocking) {
                    gemmNumberBlocked(alpha, A, B, C, aRe, aIm, aKind === 1, m, k, n, Math.max(1, blockSize ?? BLAS.settings.blockSize));
                } else {
                    gemmNumberUnblocked(alpha, A, B, C, aRe, aIm, aKind === 1, m, k, n);
                }
                return;
            }
        }

        if (Complex.realIsZero(Complex.abs(alpha))) {
            const cData = C.data;
            const cOff = C.offset;
            const cLd = C.leadingDimension;
            for (let j = 0; j < n; j++) {
                const cCol = cOff + j * cLd;
                for (let i = 0; i < m; i++) {
                    cData[cCol + i] = Complex.mul(beta, cData[cCol + i]);
                }
            }
            return;
        }

        const useBlocking = m * k * n > BLAS.settings.blockThreshold;
        if (useBlocking) {
            const bs = blockSize ?? BLAS.settings.blockSize;
            for (let jj = 0; jj < n; jj += bs) {
                const jMax = Math.min(jj + bs, n);
                for (let kk = 0; kk < k; kk += bs) {
                    const kMax = Math.min(kk + bs, k);
                    for (let ii = 0; ii < m; ii += bs) {
                        const iMax = Math.min(ii + bs, m);
                        BLAS.gemm_kernel(A, B, C, ii, iMax, jj, jMax, kk, kMax);
                    }
                }
            }
        } else {
            for (let j = 0; j < n; j++) {
                gemmGenericColumn(alpha, A, B, C, m, k, j, false);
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

        if (kA !== kB) {
            throw new Error('BLAS.gemm_block: inner dimensions mismatch A.cols != B.rows');
        }
        if (C.rows !== m || (C.rows ? C.columns : undefined) !== n) {
            throw new Error('BLAS.gemm_block: output dimension mismatch with C');
        }

        const aData = A.data;
        const aOff = A.offset;
        const aLd = A.leadingDimension;
        const bData = B.data;
        const bOff = B.offset;
        const bLd = B.leadingDimension;
        const cData = C.data;
        const cOff = C.offset;
        const cLd = C.leadingDimension;

        if (Complex.engine === 'number' && isPlainComplexNumber(alpha) && isPlainComplexNumber(beta)) {
            const alphaRe = alpha.re;
            const alphaIm = alpha.im;
            const betaRe = beta.re;
            const betaIm = beta.im;
            const betaZero = isZeroMagnitude(betaRe, betaIm);
            const betaNotOne = !betaZero && Complex.toBoolean(Complex.ne(beta, Complex.one()));

            if (isZeroMagnitude(alphaRe, alphaIm)) {
                if (betaZero) {
                    for (let j = 0; j < n; j++) {
                        const cCol = cOff + j * cLd;
                        for (let i = 0; i < m; i++) cData[cCol + i] = new ComplexNumber(0, 0);
                    }
                } else if (betaNotOne) {
                    gemmScaleMatrixNumber(beta, C, m, n);
                }
                return;
            }
            if (m === 0 || n === 0) return;

            const [aRe, aIm] = getScratchA(m * kA);
            const aKind = unboxSubmatrix(A, 0, 0, m, kA, aRe, aIm);
            if (aKind >= 0) {
                const [bRe, bIm] = getScratchB(kA);
                const [cRe, cIm] = getScratchC(m);
                const touched = betaZero || betaNotOne ? null : getScratchTouched(m);
                for (let j = 0; j < n; j++) {
                    const bCol = bOff + j * bLd;
                    const cCol = cOff + j * cLd;
                    const bKind = unboxContiguousSlice(bData, bCol, kA, bRe, bIm);
                    let cAllPlain = bKind >= 0;
                    if (cAllPlain) {
                        if (betaZero) {
                            cRe.fill(0, 0, m);
                            cIm.fill(0, 0, m);
                        } else {
                            for (let i = 0; i < m; i++) {
                                const cv = cData[cCol + i];
                                if (!isPlainComplexNumber(cv)) {
                                    cAllPlain = false;
                                    break;
                                }
                                if (betaNotOne) {
                                    if (betaIm === 0 && cv.im === 0) {
                                        cRe[i] = betaRe * cv.re;
                                        cIm[i] = 0;
                                    } else {
                                        cRe[i] = betaRe * cv.re - betaIm * cv.im;
                                        cIm[i] = betaRe * cv.im + betaIm * cv.re;
                                    }
                                } else {
                                    cRe[i] = cv.re;
                                    cIm[i] = cv.im;
                                }
                            }
                        }
                    }
                    if (!cAllPlain) {
                        for (let i = 0; i < m; i++) {
                            if (betaZero) cData[cCol + i] = Complex.zero();
                            else if (betaNotOne) cData[cCol + i] = Complex.mul(beta, cData[cCol + i]);
                        }
                        for (let p = 0; p < kA; p++) {
                            const bp = bData[bCol + p];
                            const aCol = aOff + p * aLd;
                            for (let i = 0; i < m; i++) {
                                const a_ik = aData[aCol + i];
                                if (Complex.realIsZero(Complex.abs(a_ik))) continue;
                                cData[cCol + i] = Complex.add(cData[cCol + i], Complex.mul(alpha, Complex.mul(a_ik, bp)));
                            }
                        }
                        continue;
                    }
                    if (touched) touched.fill(0, 0, m);
                    if (aKind === 1 && bKind === 1 && alphaIm === 0) {
                        if (touched) {
                            for (let p = 0; p < kA; p++) {
                                const br = bRe[p];
                                const aBase = p * m;
                                for (let i = 0; i < m; i++) {
                                    const ar = aRe[aBase + i];
                                    if (ar === 0) continue;
                                    cRe[i] += alphaRe * (ar * br);
                                    cIm[i] += 0;
                                    touched[i] = 1;
                                }
                            }
                        } else {
                            for (let p = 0; p < kA; p++) {
                                const br = bRe[p];
                                const aBase = p * m;
                                for (let i = 0; i < m; i++) {
                                    const ar = aRe[aBase + i];
                                    if (ar === 0) continue;
                                    cRe[i] += alphaRe * (ar * br);
                                    cIm[i] += 0;
                                }
                            }
                        }
                    } else {
                        for (let p = 0; p < kA; p++) {
                            const br = bRe[p];
                            const bi = bIm[p];
                            const aBase = p * m;
                            for (let i = 0; i < m; i++) {
                                const ar = aRe[aBase + i];
                                const ai = aIm[aBase + i];
                                if (isZeroMagnitude(ar, ai)) continue;
                                const pRe = ai === 0 && bi === 0 ? ar * br : ar * br - ai * bi;
                                const pIm = ai === 0 && bi === 0 ? 0 : ar * bi + ai * br;
                                const sRe = alphaIm === 0 && pIm === 0 ? alphaRe * pRe : alphaRe * pRe - alphaIm * pIm;
                                const sIm = alphaIm === 0 && pIm === 0 ? 0 : alphaRe * pIm + alphaIm * pRe;
                                cRe[i] += sRe;
                                cIm[i] += sIm;
                                if (touched) touched[i] = 1;
                            }
                        }
                    }
                    if (touched) {
                        for (let i = 0; i < m; i++) {
                            if (touched[i]) cData[cCol + i] = new ComplexNumber(cRe[i], cIm[i]);
                        }
                    } else {
                        for (let i = 0; i < m; i++) {
                            cData[cCol + i] = new ComplexNumber(cRe[i], cIm[i]);
                        }
                    }
                }
                return;
            }
        }

        if (Complex.realIsZero(Complex.abs(alpha))) {
            if (Complex.realIsZero(Complex.abs(beta))) {
                for (let j = 0; j < n; j++) {
                    const cCol = cOff + j * cLd;
                    for (let i = 0; i < m; i++) cData[cCol + i] = Complex.zero();
                }
            } else if (Complex.toBoolean(Complex.ne(beta, Complex.one()))) {
                for (let j = 0; j < n; j++) {
                    const cCol = cOff + j * cLd;
                    for (let i = 0; i < m; i++) cData[cCol + i] = Complex.mul(beta, cData[cCol + i]);
                }
            }
            return;
        }

        const bs = Math.max(1, Math.floor(blockSize ?? BLAS.settings.blockSize));
        const betaZero = Complex.realIsZero(Complex.abs(beta));
        const betaNotOne = !betaZero && Complex.toBoolean(Complex.ne(beta, Complex.one()));

        for (let jj = 0; jj < n; jj += bs) {
            const jEnd = Math.min(jj + bs, n);
            for (let ii = 0; ii < m; ii += bs) {
                const iEnd = Math.min(ii + bs, m);

                if (betaZero) {
                    for (let j = jj; j < jEnd; j++) {
                        const cCol = cOff + j * cLd;
                        for (let i = ii; i < iEnd; i++) cData[cCol + i] = Complex.zero();
                    }
                } else if (betaNotOne) {
                    for (let j = jj; j < jEnd; j++) {
                        const cCol = cOff + j * cLd;
                        for (let i = ii; i < iEnd; i++) cData[cCol + i] = Complex.mul(beta, cData[cCol + i]);
                    }
                }

                for (let kk = 0; kk < kA; kk += bs) {
                    const kEnd = Math.min(kk + bs, kA);
                    for (let j = jj; j < jEnd; j++) {
                        const bCol = bOff + j * bLd;
                        const cCol = cOff + j * cLd;
                        for (let k = kk; k < kEnd; k++) {
                            const b_kj = bData[bCol + k];
                            const aCol = aOff + k * aLd;
                            for (let i = ii; i < iEnd; i++) {
                                const a_ik = aData[aCol + i];
                                if (Complex.realIsZero(Complex.abs(a_ik))) continue;
                                cData[cCol + i] = Complex.add(cData[cCol + i], Complex.mul(alpha, Complex.mul(a_ik, b_kj)));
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

        const xData = new Array<ComplexType>(m * n);
        const bData = B.data;
        const bOff = B.offset;
        const bLd = B.leadingDimension;
        for (let j = 0; j < n; j++) {
            const bCol = bOff + j * bLd;
            const xCol = j * m;
            for (let i = 0; i < m; i++) {
                xData[xCol + i] = bData[bCol + i];
            }
        }
        const X: MatrixRef<ComplexType> = matrixRef(xData, m, n);
        if (m === 0 || n === 0) return X;

        const upper = (uplo === 'upper' && transA === 'N') || (uplo === 'lower' && transA !== 'N');

        if (Complex.engine === 'number') {
            if (side === 'left' ? trsmLeftNumber(A, xData, m, n, upper, transA, unitDiagonal) : trsmRightNumber(A, xData, m, n, upper, transA, unitDiagonal)) {
                return X;
            }
        }

        const aData = A.data;
        const aOff = A.offset;
        const aLd = A.leadingDimension;
        if (side === 'left') {
            for (let j = 0; j < n; j++) {
                const xCol = j * m;
                for (let step = 0; step < m; step++) {
                    const i = upper ? m - 1 - step : step;
                    let sum = xData[xCol + i];
                    const kStart = upper ? i + 1 : 0;
                    const kEnd = upper ? m : i;
                    for (let k = kStart; k < kEnd; k++) {
                        const aik = transA === 'N' ? aData[aOff + i + k * aLd] : transA === 'T' ? aData[aOff + k + i * aLd] : Complex.conj(aData[aOff + k + i * aLd]);
                        sum = Complex.sub(sum, Complex.mul(aik, xData[xCol + k]));
                    }
                    if (!unitDiagonal) {
                        const aii = transA === 'C' ? Complex.conj(aData[aOff + i + i * aLd]) : aData[aOff + i + i * aLd];
                        sum = Complex.rdiv(sum, aii);
                    }
                    xData[xCol + i] = sum;
                }
            }
        } else {
            for (let step = 0; step < n; step++) {
                const j = upper ? step : n - 1 - step;
                const xCol = j * m;
                const kStart = upper ? 0 : j + 1;
                const kEnd = upper ? j : n;
                for (let k = kStart; k < kEnd; k++) {
                    const akj = transA === 'N' ? aData[aOff + k + j * aLd] : transA === 'T' ? aData[aOff + j + k * aLd] : Complex.conj(aData[aOff + j + k * aLd]);
                    const kCol = k * m;
                    for (let i = 0; i < m; i++) {
                        xData[xCol + i] = Complex.sub(xData[xCol + i], Complex.mul(xData[kCol + i], akj));
                    }
                }
                if (!unitDiagonal) {
                    const ajj = transA === 'C' ? Complex.conj(aData[aOff + j + j * aLd]) : aData[aOff + j + j * aLd];
                    for (let i = 0; i < m; i++) {
                        xData[xCol + i] = Complex.rdiv(xData[xCol + i], ajj);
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
    if ('rows' in A) {
        const rows = A.rows;
        const columns = A.columns;
        const result = new Array<ComplexType>(rows * columns);
        const src = A.data;
        const off = A.offset;
        const ld = A.leadingDimension;
        if (Complex.engine === 'number') {
            for (let j = 0; j < columns; j++) {
                const srcCol = off + j * ld;
                const dstCol = j * rows;
                for (let i = 0; i < rows; i++) {
                    const v = src[srcCol + i];
                    result[dstCol + i] = isPlainComplexNumber(v) ? new ComplexNumber(v.re, v.im, v.type) : Complex.copy(v);
                }
            }
        } else {
            for (let j = 0; j < columns; j++) {
                const srcCol = off + j * ld;
                const dstCol = j * rows;
                for (let i = 0; i < rows; i++) {
                    result[dstCol + i] = Complex.copy(src[srcCol + i]);
                }
            }
        }
        return matrixRef(result, rows, columns);
    }
    return vectorRef(vectorMap(A, (value) => Complex.copy(value)));
}
