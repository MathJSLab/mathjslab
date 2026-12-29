/** A borrowed segment of an ordinary array. Metadata never owns or copies slots. */
export type VectorRef<T> = {
    readonly data: T[];
    readonly offset: number;
    readonly length: number;
    readonly increment: number;
};

/** Column-major matrix, possibly a submatrix of a larger leading dimension. */
export type MatrixRef<T> = {
    readonly data: T[];
    readonly offset: number;
    readonly rows: number;
    readonly columns: number;
    readonly leadingDimension: number;
};

export const vectorRef = <T>(data: T[], offset = 0, length = data.length, increment = 1): VectorRef<T> => ({ data, offset, length, increment });
export const matrixRef = <T>(data: T[], rows: number, columns: number, offset = 0, leadingDimension = Math.max(1, rows)): MatrixRef<T> => ({ data, rows, columns, offset, leadingDimension });

export const vectorSegment = <T>(v: VectorRef<T>, start: number, length: number): VectorRef<T> => ({ data: v.data, offset: v.offset + start * v.increment, length, increment: v.increment });

export const vectorMap = <T, U>(v: VectorRef<T>, callback: (value: T, index: number, vector: VectorRef<T>) => U): U[] => {
    const result = new Array<U>(v.length);
    for (let i = 0; i < v.length; i++) {
        const position = v.offset + i * v.increment;
        if (position in v.data) result[i] = callback(v.data[position], i, v);
    }
    return result;
};
export function* vectorValues<T>(v: VectorRef<T>): Generator<T> {
    for (let i = 0; i < v.length; i++) yield v.data[v.offset + i * v.increment];
}
export const reverseVector = <T>(v: VectorRef<T>): void => {
    for (let i = 0; i < Math.floor(v.length / 2); i++) {
        const a = v.offset + i * v.increment;
        const b = v.offset + (v.length - 1 - i) * v.increment;
        [v.data[a], v.data[b]] = [v.data[b], v.data[a]];
    }
};
