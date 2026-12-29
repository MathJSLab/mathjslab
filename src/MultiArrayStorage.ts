import { type MatrixRef, type VectorRef, matrixRef, vectorMap, vectorValues, reverseVector } from './ArrayReference';
type Storage<T> = { array: T[]; dimension: readonly number[] };
// Only irregular syntax/legacy inputs need row extents. Values still live solely
// in their canonical Array. Weak keys do not retain replaced storage.
const irregularRowLengths = new WeakMap<unknown[], readonly number[]>();
/** Direct access to canonical storage. Presentation coordinates are metadata only. */
export const MultiArrayStorage = {
    recordRowLengths<T>(value: Storage<T>, lengths: readonly number[]): void {
        if (lengths.some((length) => length !== value.dimension[1])) irregularRowLengths.set(value.array, lengths.slice());
        else irregularRowLengths.delete(value.array);
    },
    rowLengths<T>(value: Storage<T>): readonly number[] | undefined {
        return irregularRowLengths.get(value.array);
    },
    copyRowLengths<T, U>(source: Storage<T>, target: Storage<U>): void {
        const lengths = irregularRowLengths.get(source.array);
        if (lengths) irregularRowLengths.set(target.array, lengths);
    },
    /** Reject overwide row imports independently of rank or trailing singleton dimensions. */
    validateRowWidth<T>(value: Storage<T>, columns: number, row: number): void {
        if (value.dimension[0] > 0 && columns > value.dimension[1])
            throw new RangeError('MultiArray: row ' + (row + 1) + ' has ' + columns + ' columns; expected at most ' + value.dimension[1] + '.');
    },
    logicalLength<T>(value: Storage<T>): number {
        return value.array.length;
    },
    linearValues<T>(value: Storage<T>): T[] {
        return Array.from(value.array);
    },
    linearIndexToRowColumn(rows: number, columns: number, index: number): [number, number] {
        const pageLength = rows * columns,
            indexPage = index % pageLength;
        return [Math.floor(index / pageLength) * rows + (indexPage % rows), Math.floor(indexPage / rows)];
    },
    rowColumnIndex(dimension: readonly number[], row: number, column: number): number {
        const m = dimension[0];
        return Math.floor(row / m) * m * dimension[1] + column * m + (row % m);
    },
    getLinear<T>(value: Storage<T>, index: number): T {
        return value.array[index];
    },
    setLinear<T>(value: Storage<T>, index: number, element: T): void {
        value.array[index] = element;
    },
    getMatrix<T>(value: Storage<T>, row: number, column: number): T {
        return value.array[MultiArrayStorage.rowColumnIndex(value.dimension, row, column)];
    },
    setMatrix<T>(value: Storage<T>, row: number, column: number, element: T): void {
        value.array[MultiArrayStorage.rowColumnIndex(value.dimension, row, column)] = element;
    },
    rowCount<T>(value: Storage<T>): number {
        const lengths = irregularRowLengths.get(value.array);
        if (lengths) return lengths.length;
        const [rows, columns] = value.dimension;
        if (rows > 0 && columns > 0) {
            const pageLength = rows * columns;
            return Math.floor(value.array.length / pageLength) * rows + Math.min(rows, value.array.length % pageLength);
        }
        return columns ? Math.ceil(value.array.length / columns) : rows * value.dimension.slice(2).reduce((a, b) => a * b, 1);
    },
    row<T>(value: Storage<T>, row: number): VectorRef<T> {
        const m = value.dimension[0],
            data = value.array;
        const offset = Math.floor(row / m) * m * value.dimension[1] + (row % m);
        const lengths = irregularRowLengths.get(data);
        let length = lengths?.[row] ?? value.dimension[1];
        // A write into a formerly empty syntax row extends its extent, just as
        // an indexed assignment extended the former row Array. No values are cached.
        if (lengths && value.dimension.length === 2 && m > 0) {
            for (let c = Math.ceil(data.length / m) - 1; c >= length; c--) {
                if (offset + c * m in data) {
                    length = c + 1;
                    break;
                }
            }
        }
        return { data, offset, length, increment: m };
    },
    matrix<T>(value: Storage<T>, page = 0): MatrixRef<T> {
        return matrixRef(value.array, value.dimension[0], value.dimension[1], page * value.dimension[0] * value.dimension[1]);
    },
    *rowReferences<T>(value: Storage<T>): Generator<VectorRef<T>> {
        for (let i = 0, count = MultiArrayStorage.rowCount(value); i < count; i++) yield MultiArrayStorage.row(value, i);
    },
    mapRows<T, U>(value: Storage<T>, callback: (row: VectorRef<T>, index: number) => U, start = 0, end: number = MultiArrayStorage.rowCount(value)): U[] {
        const result: U[] = [];
        for (let i = start; i < end; i++) result.push(callback(MultiArrayStorage.row(value, i), i - start));
        return result;
    },
    forEachRow<T>(value: Storage<T>, callback: (row: VectorRef<T>, index: number) => void): void {
        for (let i = 0, count = MultiArrayStorage.rowCount(value); i < count; i++) callback(MultiArrayStorage.row(value, i), i);
    },
    mapRowOrder<T, U>(value: Storage<T>, callback: (element: T, column: number, row: VectorRef<T>, rowIndex: number) => U): U[] {
        const captured = { array: value.array, dimension: value.dimension.slice() };
        const result = new Array<U>(captured.array.length);
        for (let r = 0, count = MultiArrayStorage.rowCount(captured); r < count; r++) {
            const row = MultiArrayStorage.row(captured, r);
            for (let c = 0; c < row.length; c++) {
                const position = row.offset + c * row.increment;
                if (position in row.data) result[position] = callback(row.data[position], c, row, r);
            }
        }
        MultiArrayStorage.copyRowLengths(captured, { array: result, dimension: captured.dimension });
        return result;
    },
    assignMatrix<T>(value: Storage<T>, source: MatrixRef<T> | Storage<T>): void {
        if ('array' in source) {
            value.array = source.array;
            return;
        }
        if (source.offset === 0 && source.leadingDimension === Math.max(1, source.rows) && source.data.length === source.rows * source.columns) {
            value.array = source.data;
            return;
        }
        const data = new Array<T>(source.rows * source.columns);
        for (let c = 0; c < source.columns; c++) for (let r = 0; r < source.rows; r++) data[r + c * source.rows] = source.data[source.offset + r + c * source.leadingDimension];
        value.array = data;
    },
    /**
     * Import a row-oriented boundary once; no row layout is retained.
     * @throws RangeError For overwide rows with a positive first dimension.
     */
    assignRows<T>(value: Storage<T>, rows: T[][]): void {
        value.array = new Array<T>(rows.length * value.dimension[1]);
        for (let r = 0; r < rows.length; r++) {
            // Keep the former count observation; new imports never allocate alternate page pitches.
            void rows.length;
            const columns = rows[r].length;
            MultiArrayStorage.validateRowWidth(value, columns, r);
            const target = MultiArrayStorage.row(value, r);
            for (let c = 0; ; c++) {
                const length = rows[r].length;
                MultiArrayStorage.validateRowWidth(value, length, r);
                if (!(c < length)) break;
                if (c in rows[r]) {
                    // Retain the assignment address evaluated before the source Get.
                    const data = target.data,
                        index = target.offset + c * target.increment;
                    const element = rows[r][c];
                    MultiArrayStorage.validateRowWidth(value, c + 1, r);
                    data[index] = element;
                } else MultiArrayStorage.validateRowWidth(value, c + 1, r);
            }
        }
        MultiArrayStorage.recordRowLengths(
            value,
            rows.map((row, index) => {
                const columns = row.length;
                MultiArrayStorage.validateRowWidth(value, columns, index);
                return columns;
            }),
        );
    },
    writeRow<T>(value: Storage<T>, index: number, row: readonly T[]): void {
        for (let c = 0; c < row.length; c++) value.array[MultiArrayStorage.rowColumnIndex(value.dimension, index, c)] = row[c];
    },
    mapVector: vectorMap,
    values: vectorValues,
    reverseVector,
    swapRows<T>(value: Storage<T>, first: number, second: number): void {
        for (let c = 0; c < value.dimension[1]; c++) {
            const a = MultiArrayStorage.rowColumnIndex(value.dimension, first, c),
                b = MultiArrayStorage.rowColumnIndex(value.dimension, second, c);
            [value.array[a], value.array[b]] = [value.array[b], value.array[a]];
        }
    },
    reverseRows<T>(value: Storage<T>): void {
        const n = MultiArrayStorage.rowCount(value);
        for (let i = 0; i < Math.floor(n / 2); i++)
            for (let c = 0; c < value.dimension[1]; c++) {
                const a = MultiArrayStorage.rowColumnIndex(value.dimension, i, c),
                    b = MultiArrayStorage.rowColumnIndex(value.dimension, n - 1 - i, c);
                [value.array[a], value.array[b]] = [value.array[b], value.array[a]];
            }
    },
};
