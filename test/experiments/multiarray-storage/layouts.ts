// Isolated storage models. Nothing in src imports this module.
// These own rectangular containers of references; they do not implement MultiArray's public host API.
export const kinds = ['rows', 'columns', 'linear'] as const;
export type Kind = (typeof kinds)[number];
type Geometry = { dimensions: readonly number[]; height: number; width: number; pages: number; length: number };
export type Layout<T> = Geometry & ({ kind: 'rows'; rows: T[][] } | { kind: 'columns'; columns: T[][] } | { kind: 'linear'; data: T[] });

function geometry(dimensions: readonly number[]): Geometry {
    if (dimensions.length < 2 || dimensions.some((d) => !Number.isSafeInteger(d) || d < 0)) throw new RangeError('Expected at least two nonnegative integer dimensions.');
    const [height, width] = dimensions;
    const pages = dimensions.slice(2).reduce((a, b) => a * b, 1);
    const length = height * width * pages;
    if ([length, height * pages, width * pages].some((n) => !Number.isSafeInteger(n) || n > 0xffffffff)) throw new RangeError('Experiment exceeds ordinary Array length limits.');
    return { dimensions: dimensions.slice(), height, width, pages, length };
}

// valueAt is a pure fixture lookup, not a port of the effectful MultiArray constructor callback.
export function create<T>(kind: Kind, dimensions: readonly number[], valueAt: (_linear: number) => T): Layout<T> {
    const g = geometry(dimensions);
    if (kind === 'rows') {
        const rows = Array.from({ length: g.height * g.pages }, (_, physicalRow) =>
            Array.from({ length: g.width }, (_, column) => valueAt(Math.floor(physicalRow / g.height) * g.height * g.width + column * g.height + (physicalRow % g.height))),
        );
        return { ...g, kind, rows };
    }
    if (kind === 'columns')
        return { ...g, kind, columns: Array.from({ length: g.width * g.pages }, (_, column) => Array.from({ length: g.height }, (_, row) => valueAt(column * g.height + row))) };
    return { ...g, kind, data: Array.from({ length: g.length }, (_, linear) => valueAt(linear)) };
}

export function get<T>(layout: Layout<T>, linear: number): T {
    if (layout.kind === 'linear') return layout.data[linear];
    if (layout.kind === 'columns') return layout.columns[Math.floor(linear / layout.height)][linear % layout.height];
    const pageLength = layout.height * layout.width;
    return layout.rows[Math.floor(linear / pageLength) * layout.height + (linear % layout.height)][Math.floor((linear % pageLength) / layout.height)];
}

export function set<T>(layout: Layout<T>, linear: number, value: T): void {
    if (layout.kind === 'linear') layout.data[linear] = value;
    else if (layout.kind === 'columns') layout.columns[Math.floor(linear / layout.height)][linear % layout.height] = value;
    else {
        const pageLength = layout.height * layout.width;
        layout.rows[Math.floor(linear / pageLength) * layout.height + (linear % layout.height)][Math.floor((linear % pageLength) / layout.height)] = value;
    }
}

export function linearValues<T>(layout: Layout<T>): T[] {
    return Array.from({ length: layout.length }, (_, i) => get(layout, i));
}

export function importRows<T>(kind: Kind, dimensions: readonly number[], rows: readonly T[][]): Layout<T> {
    const g = geometry(dimensions);
    if (rows.length !== g.height * g.pages || rows.some((row) => row.length !== g.width)) throw new RangeError('Experiments accept only rectangular, shape-consistent row input.');
    if (kind === 'rows') return { ...g, kind, rows: rows.map((row) => row.slice()) };
    return create(kind, dimensions, (i) => rows[Math.floor(i / (g.height * g.width)) * g.height + (i % g.height)][Math.floor(i / g.height) % g.width]);
}

// Returns fresh row containers and the same element references. This is an explicit conversion, never a mutable facade.
export function exportRows<T>(layout: Layout<T>): T[][] {
    if (layout.kind === 'rows') return layout.rows.map((row) => row.slice());
    return Array.from({ length: layout.height * layout.pages }, (_, row) =>
        Array.from({ length: layout.width }, (_, column) => get(layout, Math.floor(row / layout.height) * layout.height * layout.width + column * layout.height + (row % layout.height))),
    );
}

export function cloneReferences<T>(layout: Layout<T>): Layout<T> {
    if (layout.kind === 'linear') return { ...layout, dimensions: layout.dimensions.slice(), data: layout.data.slice() };
    if (layout.kind === 'columns') return { ...layout, dimensions: layout.dimensions.slice(), columns: layout.columns.map((column) => column.slice()) };
    return { ...layout, dimensions: layout.dimensions.slice(), rows: layout.rows.map((row) => row.slice()) };
}

// Traversal remains row-oriented even when the result container is column-oriented or linear.
// The callback deliberately has no live-row argument: reproducing that host API needs a separate compatibility design.
export function mapLegacyOrder<T, U>(layout: Layout<T>, callback: (_value: T, _linear: number, _physicalRow: number, _column: number) => U): Layout<U> {
    const result = create<U | undefined>(layout.kind, layout.dimensions, () => undefined);
    for (let p = 0; p < layout.pages; p++) {
        for (let r = 0; r < layout.height; r++) {
            for (let c = 0; c < layout.width; c++) {
                const i = p * layout.height * layout.width + c * layout.height + r;
                set(result, i, callback(get(layout, i), i, p * layout.height + r, c));
            }
        }
    }
    return result as Layout<U>;
}

// Borrowing is restricted to the unchanged row model for this complete boundary-cost experiment.
// Input is read-only; the output belongs to this operation. No live public storage is replaced.
export function legacyPipeline<T, U>(kind: Kind, dimensions: readonly number[], rows: T[][], callback: (_value: T) => U): U[][] {
    if (kind === 'rows') return rows.map((row) => row.map(callback));
    return exportRows(mapLegacyOrder(importRows(kind, dimensions, rows), callback));
}

export function growRows<T>(layout: Layout<T>, count: number, fill: () => T): Layout<T> {
    if (!Number.isSafeInteger(count) || count < 0) throw new RangeError('Invalid row growth.');
    const dimensions = layout.dimensions.slice();
    dimensions[0] += count;
    const g = geometry(dimensions);
    if (layout.kind === 'columns') {
        return {
            ...g,
            kind: 'columns',
            columns: layout.columns.map((column) => {
                const result = column.slice();
                for (let i = 0; i < count; i++) result.push(fill());
                return result;
            }),
        };
    }
    if (layout.kind === 'rows') {
        const rows: T[][] = [];
        for (let p = 0; p < layout.pages; p++) {
            for (let r = 0; r < layout.height; r++) rows.push(layout.rows[p * layout.height + r].slice());
            for (let r = 0; r < count; r++) rows.push(Array.from({ length: layout.width }, fill));
        }
        return { ...g, kind: 'rows', rows };
    }
    const data = new Array<T>(g.length);
    for (let c = 0; c < g.width * g.pages; c++) {
        for (let r = 0; r < layout.height; r++) data[c * g.height + r] = layout.data[c * layout.height + r];
        for (let r = layout.height; r < g.height; r++) data[c * g.height + r] = fill();
    }
    return { ...g, kind: 'linear', data };
}

// All candidates copy positions. The linear model does not silently introduce shared/COW reshape semantics.
export function reshapeReferences<T>(layout: Layout<T>, dimensions: readonly number[]): Layout<T> {
    const g = geometry(dimensions);
    if (g.length !== layout.length) throw new RangeError('Reshape length mismatch.');
    if (layout.kind === 'linear') return { ...g, kind: 'linear', data: layout.data.slice() };
    return create(layout.kind, dimensions, (i) => get(layout, i));
}

function strides(dimensions: readonly number[]): number[] {
    let stride = 1;
    return dimensions.map((dimension) => {
        const result = stride;
        stride *= dimension;
        return result;
    });
}

export function permute<T>(layout: Layout<T>, axes: readonly number[]): Layout<T> {
    if (axes.length !== layout.dimensions.length || new Set(axes).size !== axes.length || axes.some((axis) => !Number.isInteger(axis) || axis < 0 || axis >= axes.length))
        throw new RangeError('Invalid permutation.');
    const dimensions = axes.map((axis) => layout.dimensions[axis]);
    const sourceStrides = strides(layout.dimensions);
    const destinationStrides = strides(dimensions);
    return create(layout.kind, dimensions, (i) => {
        let source = 0;
        for (let axis = 0; axis < axes.length; axis++) source += (Math.floor(i / destinationStrides[axis]) % dimensions[axis]) * sourceStrides[axes[axis]];
        return get(layout, source);
    });
}

// Independent mathematical folds, not emulations of the legacy shared-initial MultiArray.reduce contract.
export function foldAxis<T, U>(layout: Layout<T>, axis: number, initial: () => U, add: (_accumulator: U, _value: T) => U): Layout<U> {
    if (!Number.isInteger(axis) || axis < 0 || axis >= layout.dimensions.length) throw new RangeError('Invalid fold axis.');
    const dimensions = layout.dimensions.slice();
    dimensions[axis] = 1;
    const sourceStrides = strides(layout.dimensions);
    const destinationStrides = strides(dimensions);
    return create(layout.kind, dimensions, (i) => {
        let base = 0;
        for (let d = 0; d < dimensions.length; d++) base += (Math.floor(i / destinationStrides[d]) % dimensions[d]) * sourceStrides[d];
        let accumulator = initial();
        for (let n = 0; n < layout.dimensions[axis]; n++) accumulator = add(accumulator, get(layout, base + n * sourceStrides[axis]));
        return accumulator;
    });
}

export function sortFirstAxis<T>(layout: Layout<T>, compare: (_a: T, _b: T) => number): Layout<T> {
    const result = cloneReferences(layout);
    if (result.kind === 'columns') {
        for (const column of result.columns) column.sort(compare);
    } else {
        for (let q = 0; q < result.width * result.pages; q++) {
            const column = Array.from({ length: result.height }, (_, r) => get(result, q * result.height + r));
            column.sort(compare);
            for (let r = 0; r < result.height; r++) set(result, q * result.height + r, column[r]);
        }
    }
    return result;
}

export type MatrixWindow<T> = { storage: Layout<T>; offset: number; rows: number; columns: number; rowStride: number; columnStride: number };
export function window<T>(storage: Layout<T>, row: number, column: number, rows: number, columns: number, page = 0): MatrixWindow<T> {
    if ([row, column, rows, columns, page].some((n) => !Number.isInteger(n) || n < 0) || row + rows > storage.height || column + columns > storage.width || page >= storage.pages)
        throw new RangeError('Invalid matrix window.');
    return { storage, offset: page * storage.height * storage.width + column * storage.height + row, rows, columns, rowStride: 1, columnStride: storage.height };
}

// Identical i,j,k arithmetic order for all storage models; offsets use the parent leading dimension.
export function gemm<T>(kind: Kind, left: MatrixWindow<T>, right: MatrixWindow<T>, zero: () => T, multiplyAccumulate: (_sum: T, _a: T, _b: T) => T): Layout<T> {
    if (left.columns !== right.rows) throw new RangeError('Nonconformant matrix windows.');
    const result = create<T | undefined>(kind, [left.rows, right.columns], () => undefined);
    for (let i = 0; i < left.rows; i++) {
        for (let j = 0; j < right.columns; j++) {
            let sum = zero();
            for (let k = 0; k < left.columns; k++) {
                sum = multiplyAccumulate(
                    sum,
                    get(left.storage, left.offset + i * left.rowStride + k * left.columnStride),
                    get(right.storage, right.offset + k * right.rowStride + j * right.columnStride),
                );
            }
            set(result, j * left.rows + i, sum);
        }
    }
    return result as Layout<T>;
}

export function renderRows<T>(layout: Layout<T>, text: (_value: T) => string): string {
    const rows: string[] = [];
    for (let p = 0; p < layout.pages; p++) {
        for (let r = 0; r < layout.height; r++) {
            const line: string[] = [];
            for (let c = 0; c < layout.width; c++) line.push(text(get(layout, p * layout.height * layout.width + c * layout.height + r)));
            rows.push(line.join(','));
        }
    }
    return rows.join(';');
}

export function containerArrays<T>(layout: Layout<T>): number {
    return layout.kind === 'linear' ? 1 : 1 + (layout.kind === 'rows' ? layout.rows.length : layout.columns.length);
}

export function scanDirect<T>(layout: Layout<T>, value: (_element: T) => number): number {
    let checksum = 0;
    if (layout.kind === 'linear') for (const element of layout.data) checksum += value(element);
    else {
        const lines = layout.kind === 'rows' ? layout.rows : layout.columns;
        for (const line of lines) for (const element of line) checksum += value(element);
    }
    return checksum;
}
