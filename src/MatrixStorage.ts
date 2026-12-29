import { type MatrixRef, type VectorRef, matrixRef, vectorMap } from './ArrayReference';

/** Allocation and borrowed segments for raw numerical kernels. All slots are column-major. */
export const MatrixStorage = {
    create<T>(rows: number, columns: number, fill?: (row: number, column: number) => T): MatrixRef<T> {
        const result = matrixRef(new Array<T>(rows * columns), rows, columns);
        if (fill) for (let i = 0; i < rows; i++) for (let j = 0; j < columns; j++) result.data[i + j * rows] = fill(i, j);
        return result;
    },
    fillRows<T>(rows: number, columns: number, fill: (row: number) => T): MatrixRef<T> {
        const result = MatrixStorage.create<T>(rows, columns);
        for (let i = 0; i < rows; i++) {
            const value = fill(i);
            for (let j = 0; j < columns; j++) result.data[i + j * rows] = value;
        }
        return result;
    },
    /** Preserve legacy unguarded first-row width errors while adapting existing routines. */
    requiredColumns<T>(A: MatrixRef<T>): number {
        if (A.rows === 0) throw new TypeError("Cannot read properties of undefined (reading 'length')");
        return A.columns;
    },
    row<T>(A: MatrixRef<T>, row: number): VectorRef<T> {
        return { data: A.data, offset: A.offset + row, length: A.columns, increment: A.leadingDimension };
    },
    column<T>(A: MatrixRef<T>, column: number, start = 0, length = A.rows - start): VectorRef<T> {
        return { data: A.data, offset: A.offset + column * A.leadingDimension + start, length, increment: 1 };
    },
    submatrix<T>(A: MatrixRef<T>, row: number, column: number, rows: number, columns: number): MatrixRef<T> {
        return matrixRef(A.data, rows, columns, A.offset + row + column * A.leadingDimension, A.leadingDimension);
    },
    map<T, U>(A: MatrixRef<T>, callback: (value: T, row: number, column: number) => U): MatrixRef<U> {
        return MatrixStorage.create(A.rows, A.columns, (i, j) => callback(A.data[A.offset + i + j * A.leadingDimension], i, j));
    },
    mapRows<T, U>(A: MatrixRef<T>, callback: (row: VectorRef<T>, index: number) => U): U[] {
        return Array.from({ length: A.rows }, (_, i) => callback(MatrixStorage.row(A, i), i));
    },
    fillRow<T>(A: MatrixRef<T>, row: number, value: T): void {
        for (let j = 0; j < A.columns; j++) A.data[A.offset + row + j * A.leadingDimension] = value;
    },
    swapRows<T>(A: MatrixRef<T>, first: number, second: number): void {
        for (let j = 0; j < A.columns; j++) {
            const a = A.offset + first + j * A.leadingDimension,
                b = A.offset + second + j * A.leadingDimension;
            [A.data[a], A.data[b]] = [A.data[b], A.data[a]];
        }
    },
    vectorCopy: <T>(v: VectorRef<T>): T[] => vectorMap(v, (value) => value),
};
