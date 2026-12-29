/**
 * Isolated experiment: no production module imports this file.
 *
 * Handles own container positions, not necessarily their payload objects. A
 * reference import is a read-only POSITION SNAPSHOT, never a live row facade.
 * A copy import delegates payload ownership to the supplied copy protocol.
 * Geometry checks are NOT an engine eligibility/alias/Proxy detector. Integration
 * would require a separately proven, synchronous region without external reentry.
 * Effectful public callbacks, malformed storage and in-place writeback stay out.
 */
declare const payloadType: unique symbol;
export type LinearValue<T> = Readonly<{ dimensions: readonly number[]; length: number; [payloadType]?: T }>;
export type MatrixRegion<T> = Readonly<{ owner: LinearValue<T>; offset: number; rows: number; columns: number; rowStride: number; columnStride: number }>;
export type ImportPolicy<T> = { kind: 'references' } | { kind: 'copy-values'; copy: (_value: T) => T };
export type WorkspaceCounts = Readonly<{ rowImports: number; importedSlots: number; copyCalls: number; linearAllocations: number; rowPublications: number; publishedSlots: number }>;
export interface LinearWorkspace {
    importRows<T>(_dimensions: readonly number[], _rows: readonly (readonly T[])[], _policy: ImportPolicy<T>): LinearValue<T>;
    allocate<T>(_dimensions: readonly number[], _initial: (_linear: number) => T): LinearValue<T>;
    get<T>(_value: LinearValue<T>, _index: number): T;
    set<T>(_value: LinearValue<T>, _index: number, _element: T): void;
    matrix<T>(_value: LinearValue<T>, _page?: number): MatrixRegion<T>;
    section<T>(_parent: MatrixRegion<T>, _row: number, _column: number, _rows: number, _columns: number, _rowStep?: number, _columnStep?: number): MatrixRegion<T>;
    getAt<T>(_region: MatrixRegion<T>, _row: number, _column: number): T;
    setAt<T>(_region: MatrixRegion<T>, _row: number, _column: number, _element: T): void;
    publishRows<T>(_value: LinearValue<T>): T[][];
    counts(): WorkspaceCounts;
    close(): void;
}

type Geometry = { dimensions: readonly number[]; height: number; width: number; pages: number; physicalRows: number; length: number };
type Storage = { geometry: Geometry; data: unknown[]; writable: boolean; published: boolean };

function natural(value: number): void {
    if (!Number.isSafeInteger(value) || value < 0) throw new RangeError('Expected a nonnegative safe integer.');
}

function geometry(shape: readonly number[]): Geometry {
    if (shape.length < 2) throw new RangeError('The experiment requires at least two dimensions.');
    const dimensions = Object.freeze(Array.from(shape));
    dimensions.forEach(natural);
    const [height, width] = dimensions;
    const pages = dimensions.slice(2).reduce((a, b) => a * b, 1);
    const physicalRows = height * pages;
    const length = physicalRows * width;
    for (const size of [pages, physicalRows, length]) {
        natural(size);
        if (size > 0xffffffff) throw new RangeError('Experiment exceeds ordinary Array length limits.');
    }
    return { dimensions, height, width, pages, physicalRows, length };
}

// Reject missing/accessor slots rather than silently densifying or invoking a
// getter. Proxies can intercept reflection too: this is deliberately no trust test.
function dataSlot<T>(array: readonly T[], index: number): T {
    const descriptor = Object.getOwnPropertyDescriptor(array, String(index));
    if (!descriptor || !('value' in descriptor)) throw new TypeError('Only dense own data slots are admitted by this experiment.');
    return descriptor.value as T;
}

function regularRows<T>(g: Geometry, rows: readonly (readonly T[])[]): void {
    if (!Array.isArray(rows) || rows.length !== g.physicalRows) throw new RangeError('Row storage disagrees with the experimental shape.');
    for (let r = 0; r < g.physicalRows; r++) {
        const row = dataSlot(rows, r);
        if (!Array.isArray(row) || row.length !== g.width) throw new RangeError('Row storage must be rectangular.');
        for (let c = 0; c < g.width; c++) dataSlot(row, c);
    }
}

/**
 * The callback is a trusted test harness, not a public element callback. Reject
 * Promise/iterator results and invalidate every capability on return or failure.
 * This cannot prevent arbitrary code from scheduling tasks or mutating aliases.
 */
export function runClosedWorkspace<R>(action: (_workspace: LinearWorkspace) => R): { value: R; counts: WorkspaceCounts } {
    let active = true;
    const records = new Map<object, Storage>();
    const regions = new Set<object>();
    // Counts include attempted imports/copies/allocations if a protocol throws.
    const counts = { rowImports: 0, importedSlots: 0, copyCalls: 0, linearAllocations: 0, rowPublications: 0, publishedSlots: 0 };
    const ensureActive = () => {
        if (!active) throw new Error('Workspace is closed.');
    };
    const storageOf = <T>(value: LinearValue<T>): Storage => {
        ensureActive();
        const storage = records.get(value);
        if (!storage) throw new TypeError('Handle does not belong to this workspace.');
        if (storage.published) throw new Error('Storage was published; its private handles are retired.');
        return storage;
    };
    const position = (storage: Storage, index: number) => {
        natural(index);
        if (index >= storage.geometry.length) throw new RangeError('Linear position is outside storage.');
    };
    const own = <T>(g: Geometry, data: T[], writable: boolean): LinearValue<T> => {
        const handle = Object.freeze({ dimensions: g.dimensions, length: g.length });
        records.set(handle, { geometry: g, data, writable, published: false });
        return handle;
    };
    const recordRegion = <T>(region: MatrixRegion<T>): MatrixRegion<T> => {
        Object.freeze(region);
        regions.add(region);
        return region;
    };
    const regionStorage = <T>(region: MatrixRegion<T>): Storage => {
        const storage = storageOf(region.owner);
        if (!regions.has(region)) throw new TypeError('Region does not belong to this workspace.');
        return storage;
    };
    const regionPosition = <T>(region: MatrixRegion<T>, row: number, column: number): number => {
        regionStorage(region);
        natural(row);
        natural(column);
        if (row >= region.rows || column >= region.columns) throw new RangeError('Coordinates are outside the region.');
        return region.offset + row * region.rowStride + column * region.columnStride;
    };
    const workspace: LinearWorkspace = {
        importRows<T>(shape: readonly number[], rows: readonly (readonly T[])[], policy: ImportPolicy<T>): LinearValue<T> {
            ensureActive();
            const g = geometry(shape);
            regularRows(g, rows);
            const data = new Array<T>(g.length);
            counts.rowImports++;
            counts.linearAllocations++;
            // Preserve the legacy row visitation order for copy protocol calls.
            // Public effectful copy callbacks are not automatically eligible.
            for (let physicalRow = 0; physicalRow < g.physicalRows; physicalRow++) {
                const row = dataSlot(rows, physicalRow);
                const page = Math.floor(physicalRow / g.height);
                for (let c = 0; c < g.width; c++) {
                    const source = dataSlot(row, c);
                    let element = source;
                    if (policy.kind === 'copy-values') {
                        counts.copyCalls++;
                        element = policy.copy(source);
                        ensureActive();
                    }
                    data[page * g.height * g.width + c * g.height + (physicalRow % g.height)] = element;
                    counts.importedSlots++;
                }
            }
            return own(g, data, policy.kind === 'copy-values');
        },
        allocate<T>(shape: readonly number[], initial: (_linear: number) => T): LinearValue<T> {
            ensureActive();
            const g = geometry(shape);
            const data = new Array<T>(g.length);
            counts.linearAllocations++;
            for (let i = 0; i < data.length; i++) {
                data[i] = initial(i);
                ensureActive();
            }
            return own(g, data, true);
        },
        get<T>(value: LinearValue<T>, index: number): T {
            const storage = storageOf(value);
            position(storage, index);
            return storage.data[index] as T;
        },
        set<T>(value: LinearValue<T>, index: number, element: T): void {
            const storage = storageOf(value);
            position(storage, index);
            if (!storage.writable) throw new Error('Reference imports have read-only positions; payload objects may still be shared.');
            storage.data[index] = element;
        },
        matrix<T>(value: LinearValue<T>, page = 0): MatrixRegion<T> {
            const { geometry: g } = storageOf(value);
            natural(page);
            if (page >= g.pages) throw new RangeError('Page is outside storage.');
            return recordRegion({ owner: value, offset: page * g.height * g.width, rows: g.height, columns: g.width, rowStride: 1, columnStride: g.height });
        },
        section<T>(parent: MatrixRegion<T>, row: number, column: number, rows: number, columns: number, rowStep = 1, columnStep = 1): MatrixRegion<T> {
            regionStorage(parent);
            [row, column, rows, columns, rowStep, columnStep].forEach(natural);
            if (rowStep === 0 || columnStep === 0) throw new RangeError('Section increments must be positive.');
            const fits = (start: number, count: number, step: number, extent: number) =>
                start <= extent && (count === 0 || (start < extent && Number.isSafeInteger(start + (count - 1) * step) && start + (count - 1) * step < extent));
            if (!fits(row, rows, rowStep, parent.rows) || !fits(column, columns, columnStep, parent.columns)) throw new RangeError('Section is outside its parent.');
            const offset = parent.offset + row * parent.rowStride + column * parent.columnStride;
            const rowStride = parent.rowStride * rowStep;
            const columnStride = parent.columnStride * columnStep;
            [offset, rowStride, columnStride].forEach(natural);
            return recordRegion({ owner: parent.owner, offset, rows, columns, rowStride, columnStride });
        },
        getAt<T>(region: MatrixRegion<T>, row: number, column: number): T {
            return workspace.get(region.owner, regionPosition(region, row, column));
        },
        setAt<T>(region: MatrixRegion<T>, row: number, column: number, element: T): void {
            workspace.set(region.owner, regionPosition(region, row, column), element);
        },
        publishRows<T>(value: LinearValue<T>): T[][] {
            const storage = storageOf(value);
            const g = storage.geometry;
            const rows = new Array<T[]>(g.physicalRows);
            for (let physicalRow = 0; physicalRow < g.physicalRows; physicalRow++) {
                const row = new Array<T>(g.width);
                const page = Math.floor(physicalRow / g.height);
                for (let c = 0; c < g.width; c++) row[c] = storage.data[page * g.height * g.width + c * g.height + (physicalRow % g.height)] as T;
                rows[physicalRow] = row;
            }
            counts.rowPublications++;
            counts.publishedSlots += g.length;
            storage.published = true;
            // Retire all views of this owner and release its slot buffer. Elements
            // retain their protocol-defined identities, not automatic deep isolation.
            storage.data = [];
            return rows;
        },
        counts(): WorkspaceCounts {
            ensureActive();
            return Object.freeze({ ...counts });
        },
        close(): void {
            active = false;
            records.clear();
            regions.clear();
        },
    };
    Object.freeze(workspace);
    try {
        const value = action(workspace);
        if (value && (typeof value === 'object' || typeof value === 'function') && (typeof Reflect.get(value, 'then') === 'function' || typeof Reflect.get(value, 'next') === 'function'))
            throw new TypeError('Workspace results must be synchronous, not Promise/iterator values.');
        return { value, counts: Object.freeze({ ...counts }) };
    } finally {
        workspace.close();
    }
}
