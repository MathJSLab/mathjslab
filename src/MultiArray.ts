import { type VectorRef, vectorValues } from './ArrayReference';
import type { TUnaryOperationLeftName, TBinaryOperationName } from './ComplexInterface';
import { Complex, ComplexType } from './Complex';
import { ComplexNumber } from './ComplexNumber';
import { CharString } from './CharString';
import type { RuntimeDisplay, RuntimeEvaluationContext } from './RuntimeDisplay';
import { RuntimeValue } from './RuntimeValue';
import { MultiArrayStorage } from './MultiArrayStorage';

/**
 * Object-like runtime values that may be stored directly inside a `MultiArray`.
 *
 * This structural type intentionally avoids importing concrete runtime classes
 * such as function handles, class instances, class metadata, and bound methods.
 * Array storage only needs the shared runtime value contract; behavior-specific
 * dispatch remains in the corresponding runtime modules.
 */
type RuntimeObjectElement = object & {
    type: number;
    parent?: unknown;
    copy?: () => unknown;
};

/**
 * Scalar runtime values that may be stored directly inside a `MultiArray`.
 *
 * Nested `MultiArray` values are handled by `ElementType` because MATLAB cell
 * arrays can contain arrays as elements, while numeric arrays generally store
 * scalar `ComplexType` values.
 */
type Elements = ComplexType | CharString | RuntimeObjectElement;
/**
 * Runtime value accepted in array slots and expression evaluation results.
 *
 * `null` and `undefined` are tolerated because parser/evaluator paths use empty
 * slots while constructing MATLAB-like empty arrays, structure fields, and
 * omitted values.
 */
type ElementType<ELEMENT = Elements> = MultiArray | ELEMENT | null | undefined;
/** Concrete runtime value allowed in a structure field. */
type StructureFieldElement = Exclude<ElementType, null | undefined>;
type RuntimeStructureElement = RuntimeObjectElement & {
    field: Record<string, StructureFieldElement>;
};

/**
 * Reduce factory function types.
 */

type ReduceComparisonType = 'lt' | 'gt';
type ReduceType = 'reduce' | 'cumulative' | 'cumcomparison' | 'comparison';
type ReduceElementType<ELEMENT = Elements> = ElementType<ELEMENT>;
type ReduceCallbackType = (prev: ReduceElementType, curr: ReduceElementType, index?: number) => ReduceElementType;
type ReduceCallbackOrComparisonType = ReduceCallbackType | ReduceComparisonType;
type ReduceInitialType = ReduceElementType;
type ReduceReduceHandlerType = (M: ReduceElementType, DIM?: ReduceElementType) => ReduceElementType;
type ReduceComparisonHandlerType<ELEMENT = Elements> = (...args: ElementType<ELEMENT>[]) => MultiArray<ELEMENT> | NodeReturnList | undefined;
type ReduceHandlerType = ReduceReduceHandlerType | ReduceComparisonHandlerType;
type ReturnHandlerResult = { length: number } & Record<string, ElementType | number | undefined>;
type ReturnSelector = (evaluated: ReturnHandlerResult, index: number) => ElementType;
type ReturnHandler = (length: number) => ReturnHandlerResult;
type ReducedArrayLine = ElementType[];
type NodeReturnList = {
    type: 'RETLIST';
    selector: ReturnSelector;
    handler?: ReturnHandler;
    parent?: unknown;
};

type IndexAssignmentScope = {
    resolveName(name: string): { node?: unknown } | undefined;
    defineName(name: string, node: ElementType): { node?: unknown };
};
/**
 * Runtime values accepted by native MATLAB/Octave array indexing.
 *
 * Parser nodes, structures, class objects, and arbitrary expression results
 * must be reduced or rejected before they enter the low-level indexing engine.
 */
type IndexArgument = ComplexType | MultiArray;
type NormalizedIndexingStructure = {
    isLinear: boolean;
    isLinearColonOnly: boolean;
    linearIndexDimension?: number[];
    originalIndexCount: number;
    args: ElementType[][];
    argsLength: number[];
    total: number;
};
type IndexingPlan = {
    isLinear: boolean;
    isColonOnly: boolean;
    isRowSelection: boolean;
    isColumnSelection: boolean;
    requiresCollapse: boolean;
    activeDimensions: number[];
    isFullSlice: boolean[];
    isScalarIndex: boolean[];
};
type ParentLinkedElement = {
    parent?: unknown;
};

const nodeReturnList = (selector: ReturnSelector, handler?: ReturnHandler): NodeReturnList => ({ type: 'RETLIST', selector, handler });

const throwErrorIfGreaterThanReturnList = (maxLength: number, currentLength: number): void | never => {
    if (currentLength > maxLength) {
        throw new EvalError(`element number ${currentLength} undefined in return list`);
    }
};

const nodeBoundedReturnList = (maxLength: number, selector: ReturnSelector, handler?: ReturnHandler): NodeReturnList =>
    nodeReturnList(
        (evaluated: ReturnHandlerResult, index: number): ElementType => {
            throwErrorIfGreaterThanReturnList(maxLength, evaluated.length);
            return selector(evaluated, index);
        },
        (length: number): ReturnHandlerResult => {
            throwErrorIfGreaterThanReturnList(maxLength, length);
            return handler ? handler(length) : { length };
        },
    );

const throwInvalidCallError = (name: string): never => {
    throw new EvalError(`Invalid call to ${name}.`);
};

/**
 * MATLAB/Octave-like multidimensional array container.
 *
 * `dimension` stores MATLAB-style shape metadata: `[rows, columns, pages, ...]`.
 * The backing `array` is one generic JavaScript Array in column-major order.
 * The first dimension varies fastest; subsequent pages follow consecutively.
 * Presentation row/column coordinates are translated without retaining rows.
 *
 * `isCell` distinguishes ordinary arrays from cell arrays. Cell arrays preserve
 * element identity and may contain nested arrays; ordinary arrays usually
 * contain scalar numeric/logical/string/runtime values.
 */
class MultiArray<ELEMENT = Elements> {
    /**
     * MATLAB-style dimensions (`[rows, columns, pages, blocks, ...]`).
     */
    public dimension: number[];

    /**
     * Dimensions excluding the column axis (`[rows, pages, blocks, ...]`).
     */
    public get dimensionR(): number[] {
        return [this.dimension[0], ...this.dimension.slice(2)];
    }

    /**
     * Canonical linear column-major storage.
     */
    public array: ElementType<ELEMENT>[];

    /**
     * Runtime type tag inferred from contained values.
     */
    public type: number;

    /**
     * Test whether an object is a `MultiArray` instance.
     *
     * @param obj Object to test.
     * @returns `true` when `obj` is a `MultiArray`.
     */
    public static readonly isInstanceOf = (obj: unknown): obj is MultiArray => obj instanceof MultiArray;

    /**
     * Test whether a runtime value can be consumed directly by native indexing.
     *
     * Valid subscripts are numeric/logical scalar values or numeric/logical
     * arrays. Colon ranges are represented as numeric `MultiArray` instances
     * before this boundary is reached.
     *
     * @param value Candidate subscript value.
     * @returns True when `value` is a native array-index argument.
     */
    public static isIndexArgument(value: unknown): value is IndexArgument {
        return Complex.isInstanceOf(value) || MultiArray.isInstanceOf(value);
    }

    /**
     * Validate a list of values before passing them into the indexing engine.
     *
     * Keeping this check in `MultiArray` makes every caller share the same
     * supported-subscript contract while preserving specialized error handlers
     * at higher interpreter layers.
     *
     * @param values Candidate subscript values.
     * @param role Diagnostic label used in thrown errors.
     * @returns The same values narrowed to native index arguments.
     * @throws EvalError When any value is not a valid native subscript.
     */
    public static indexArguments(values: unknown[], role: string = 'index'): IndexArgument[] {
        return values.map((value, index) => {
            if (!MultiArray.isIndexArgument(value)) {
                throw new EvalError(`${role}${index + 1}: invalid subscript type.`);
            }
            return value;
        });
    }

    /**
     * Read an array element that must be a numeric scalar.
     *
     * Native numeric/logical array operations should only reach this helper for
     * arrays whose storage is known to be numeric. The explicit guard keeps
     * malformed runtime arrays from failing later through opaque method calls.
     *
     * @param value Candidate array element.
     * @param role Diagnostic operation name.
     * @returns Numeric scalar element.
     */
    private static readonly numericElement = (value: unknown, role: string): ComplexType => {
        if (!Complex.isInstanceOf(value)) {
            throw new TypeError(`${role}: expected numeric array element.`);
        }
        return value;
    };

    /** Runtime tag for logical arrays. */
    public static readonly LOGICAL = Complex.LOGICAL;
    /** Runtime tag for real numeric arrays. */
    public static readonly REAL = Complex.REAL;
    /** Runtime tag for complex numeric arrays. */
    public static readonly COMPLEX = Complex.COMPLEX;
    /** Runtime tag for string arrays. */
    public static readonly STRING = CharString.STRING;
    /** Runtime tag for structure arrays. */
    public static readonly STRUCTURE = 4;
    /** Runtime tag for function-handle arrays. */
    public static readonly FUNCTION_HANDLE = RuntimeValue.FUNCTION_HANDLE;

    /**
     * Whether this array uses cell-array semantics.
     */
    public isCell: boolean;

    /**
     * Field schema for empty structure arrays.
     *
     * Empty MATLAB/Octave structure arrays still remember their field names
     * even though no concrete `Structure` elements exist in storage.
     */
    public emptyStructureFields?: string[];

    /**
     * Optional AST-style parent pointer used by generic value handling.
     */
    public parent?: unknown;
    private static readonly invalidStructureReferenceMessage = 'value cannot be indexed with .';

    /**
     * Create a multidimensional array.
     *
     * Scalar object fills are copied when they have value semantics (`MultiArray`,
     * `Structure`, and value-class instances). Primitive/scalar immutable values
     * are reused. Function fills receive MATLAB-style subscripts.
     *
     * @param shape Dimensions ([rows, columns, pages, blocks, ...]).
     * @param fill Fill value, fill callback, or row-oriented input (copied on construction).
     * @param iscell Whether to create a cell array.
     * @throws RangeError For overwide row input with a positive first dimension.
     */
    public constructor(shape?: number[], fill?: ElementType | ((...dims: number[]) => ElementType) | ElementType[][], iscell?: boolean) {
        this.dimension = shape ? shape.slice() : [0, 0];
        MultiArray.appendSingletonTail(this.dimension, 2);
        MultiArray.removeSingletonTail(this.dimension);
        this.array = [];
        this.isCell = iscell ?? false;
        if (!shape) {
            this.type = -1;
            return;
        }
        if (fill && Array.isArray(fill) && Array.isArray(fill[0])) {
            this.array = new Array<ElementType<ELEMENT>>(fill.length * this.dimension[1]);
            fill.forEach((row, r) => {
                // Preserve the existing outer-length observation without allocating legacy page widths.
                void fill.length;
                const columns = row.length;
                MultiArrayStorage.validateRowWidth(this, columns, r);
                // Capture LengthOfArrayLike once, without dispatching a row override.
                // Unary + preserves ToNumber errors; arithmetic avoids mutable Math helpers.
                const numericLength = +row.length;
                const length = numericLength !== numericLength || numericLength <= 0 ? 0 : numericLength >= 9007199254740991 ? 9007199254740991 : numericLength - (numericLength % 1);
                for (let c = 0; c < length; c++) {
                    if (c in row) {
                        // Preserve HasProperty/Get before validation and the copy protocol.
                        const element = row[c];
                        MultiArrayStorage.validateRowWidth(this, c + 1, r);
                        const target = MultiArrayStorage.row(this, r);
                        target.data[target.offset + c * target.increment] = RuntimeValue.copy(element) as ElementType<ELEMENT>;
                    } else {
                        // Holes count toward width without being read or materialized.
                        MultiArrayStorage.validateRowWidth(this, c + 1, r);
                    }
                }
            });
            MultiArrayStorage.recordRowLengths(
                this,
                fill.map((row, index) => {
                    const columns = row.length;
                    MultiArrayStorage.validateRowWidth(this, columns, index);
                    return columns;
                }),
            );
        } else {
            const rows = typeof fill === 'function' || !fill ? shape[0] * shape.slice(2).reduce((p, c) => p * c, 1) || 0 : this.dimensionR.reduce((p, c) => p * c, 1);
            // Retain the former outer-allocation limit even when a zero axis
            // makes the canonical element count zero.
            if (rows > 0xffffffff) throw new RangeError('Invalid array length');
            const columns = typeof fill === 'function' || !fill ? (shape[1] ?? 0) : this.dimension[1];
            const total = rows * this.dimension[1];
            const data = new Array<ElementType<ELEMENT>>(total);
            this.array = data;
            if (!fill && columns === this.dimension[1]) {
                if (Complex.engine === 'number') {
                    for (let idx = 0; idx < total; idx++) {
                        data[idx] = new ComplexNumber(0, 0, ComplexNumber.REAL) as unknown as ElementType<ELEMENT>;
                    }
                } else {
                    for (let idx = 0; idx < total; idx++) {
                        data[idx] = Complex.zero() as unknown as ElementType<ELEMENT>;
                    }
                }
            } else if (
                fill &&
                typeof fill !== 'function' &&
                columns === this.dimension[1] &&
                Complex.engine === 'number' &&
                typeof fill === 'object' &&
                (fill as { constructor?: unknown }).constructor === ComplexNumber &&
                !Object.prototype.hasOwnProperty.call(fill, 'copy')
            ) {
                const fRe = (fill as ComplexNumber).re;
                const fIm = (fill as ComplexNumber).im;
                const fType = (fill as ComplexNumber).type;
                for (let idx = 0; idx < total; idx++) {
                    data[idx] = new ComplexNumber(fRe, fIm, fType) as unknown as ElementType<ELEMENT>;
                }
            } else {
                for (let r = 0; r < rows; r++)
                    for (let c = 0; c < columns; c++) {
                        data[MultiArrayStorage.rowColumnIndex(this.dimension, r, c)] = (
                            typeof fill === 'function' ? fill(...MultiArray.rowColumnToSubscript(shape, r, c)) : fill ? RuntimeValue.copy(fill) : Complex.zero()
                        ) as ElementType<ELEMENT>;
                    }
            }
            if (columns !== this.dimension[1]) MultiArrayStorage.recordRowLengths(this, new Array(rows).fill(columns));
            if (fill && typeof fill !== 'function') this.type = (fill as ElementType)!.type;
            else if (!fill) this.type = -1;
        }
    }

    /**
     * Check if object is a scalar.
     * @param obj Any object.
     * @returns `true` if object is a scalar. false otherwise.
     */
    public static readonly isScalar = (obj: unknown): boolean => !(obj instanceof MultiArray && obj.dimension.reduce((p, c) => p * c, 1) > 1);

    /**
     * Check if object is a MultiArray and it is a row vector.
     * @param obj Any object.
     * @returns `true` if object is a row vector. false otherwise.
     */
    public static readonly isRowVector = (obj: unknown): boolean => obj instanceof MultiArray && obj.dimension.length === 2 && obj.dimension[0] === 1;

    /**
     * Convert a flat value list into a 1-by-N row vector.
     *
     * @param vector Values to store in row order.
     * @returns Row-vector `MultiArray`.
     */
    public static readonly toRowVector = (vector: ElementType[]): MultiArray => {
        const result = new MultiArray([1, vector.length]);
        result.array = vector.slice();
        return result;
    };

    /**
     * Return the first row of a row-vector array.
     *
     * @param vector Row-vector `MultiArray`.
     * @returns First-row values, borrowing regular row-vector storage or materializing the presentation row.
     */
    public static readonly fromRowVector = (vector: MultiArray): ElementType[] => {
        // Preserve the unguarded legacy selector's runtime result when no row exists.
        if (MultiArrayStorage.rowCount(vector) === 0) return undefined as unknown as ElementType[];
        return vector.dimension[0] === 1 && vector.array.length === vector.dimension[1] ? vector.array : MultiArrayStorage.mapVector(MultiArrayStorage.row(vector, 0), (value) => value);
    };

    /**
     * Check if object is a MultiArray and it is a row vector.
     * @param obj Any object.
     * @returns `true` if object is a row vector. false otherwise.
     */
    public static readonly isColumnVector = (obj: unknown): boolean => obj instanceof MultiArray && obj.dimension.length === 2 && obj.dimension[1] === 1;

    /**
     * Convert a flat value list into an N-by-1 column vector.
     *
     * @param vector Values to store in column order.
     * @returns Column-vector `MultiArray`.
     */
    public static readonly toColumnVector = (vector: ElementType[]): MultiArray => {
        const result = new MultiArray([vector.length, 1]);
        result.array = vector.slice();
        return result;
    };

    /**
     * Return the first column of a column-vector array.
     *
     * @param vector Column-vector `MultiArray`.
     * @returns Backing first column.
     */
    public static readonly fromColumnVector = (vector: MultiArray): ElementType[] => MultiArrayStorage.mapRows(vector, (row) => row.data[row.offset]);

    /**
     * Check if a MultiArray is a row vector or a column vector.
     * @param array MultiArray to test.
     * @returns `true` if `array` is a vector (column vector or row vector), otherwise `false`.
     */
    public static readonly arrayIsVector = (array: MultiArray): boolean => array.dimension.length === 2 && (array.dimension[0] === 1 || array.dimension[1] === 1);

    /**
     * Check if object is a MultiArray and it is a row vector or a column vector.
     * @param obj Any object.
     * @returns `true` if object is a row vector or a column vector. false otherwise.
     */
    public static readonly isVector = (obj: unknown): boolean => obj instanceof MultiArray && obj.dimension.length === 2 && (obj.dimension[0] === 1 || obj.dimension[1] === 1);

    /**
     * Convert a flat value list into a square diagonal matrix.
     *
     * @param vector Diagonal values.
     * @returns Square matrix with `vector` on the main diagonal.
     */
    public static readonly toDiagonalMatrix = (vector: ElementType[]): MultiArray => {
        const result = new MultiArray([vector.length, vector.length]);
        for (let i = 0; i < vector.length; i++) result.array[i + i * vector.length] = vector[i];
        return result;
    };

    /**
     * Check if object is a scalar or a 2-D MultiArray.
     * @param obj Any object.
     * @returns `true` if object is a row vector or a column vector. false otherwise.
     */
    public static readonly isMatrix = (obj: unknown): boolean => !(obj instanceof MultiArray) || obj.dimension.length === 2;

    /**
     * Returns `true` if `obj` any one of its dimensions is zero.
     * Returns `false` otherwise.
     * @param obj Any object.
     * @returns `true` if object is an empty array.
     */
    public static readonly isEmpty = (obj: unknown): boolean => obj instanceof MultiArray && obj.dimension.reduce((p, c) => p * c, 1) === 0;

    /**
     * Test whether a temporary reduced-array slot stores collected elements.
     * @param value Slot value produced by `reduceToArray`.
     * @returns `true` when the slot contains a reduced element line.
     */
    private static readonly isReducedArrayLine = (value: ElementType<ReducedArrayLine>): value is ReducedArrayLine => Array.isArray(value);

    /**
     * Test whether a reduced line contains numeric scalar values.
     * @param value Reduced line produced by `reduceToArray`.
     * @returns `true` when all collected values are complex scalars.
     */
    private static readonly isReducedComplexArrayLine = (value: ElementType<ReducedArrayLine>): value is ComplexType[] =>
        MultiArray.isReducedArrayLine(value) && value.every(Complex.isInstanceOf);

    /**
     * Check if object is a MultiArray and it is a cell array.
     * @param obj Any object.
     * @returns `true` if object is a cell array. false otherwise.
     */
    public static readonly isCellArray = (obj: unknown): boolean => obj instanceof MultiArray && obj.isCell;

    /**
     * Test whether any array element is a complex numeric value.
     *
     * @param M Array to scan.
     * @returns `true` when at least one element has a nonzero imaginary part.
     */
    public static readonly isComplexMultiArray = (M: MultiArray): boolean => {
        let result = false;
        for (let i = 0; i < M.dimensionR.reduce((a, b) => a * b, 1); i++) {
            for (let j = 0; j < M.dimension[1]; j++) {
                if (Complex.isComplexValue(MultiArray.numericElement(M.array[MultiArrayStorage.rowColumnIndex(M.dimension, i, j)], 'isComplexMultiArray'))) {
                    result = true;
                    break;
                }
            }
        }
        return result;
    };

    /**
     * Set type property in place with maximum value of array items type.
     * @param M MultiArray to set type property.
     */
    public static readonly setType = (M: MultiArray): void => {
        if (MultiArray.isEmpty(M) && Array.isArray(M.emptyStructureFields)) {
            M.type = MultiArray.STRUCTURE;
            return;
        }
        if (!MultiArrayStorage.rowLengths(M)) {
            const dims = M.dimension;
            let expected = 1;
            for (let i = 0; i < dims.length; i++) expected *= dims[i];
            const data = M.array;
            if (data.length === expected) {
                let maxType = -Infinity;
                for (let i = 0; i < expected; i++) {
                    if (i in data) {
                        const t = data[i]!.type;
                        if (t > maxType || Number.isNaN(t)) maxType = t;
                    } else {
                        maxType = NaN;
                        break;
                    }
                }
                M.type = maxType;
                return;
            }
        }
        M.type = Math.max(...MultiArrayStorage.mapRows(M, (row) => Math.max(...MultiArrayStorage.mapVector(row, (value) => value!.type))));
    };

    /**
     * Test if two array are equals.
     * @param left Array<boolean | number | string>.
     * @param right Array<boolean | number | string>.
     * @returns true if two arrays are equals. false otherwise.
     */
    public static readonly arrayEquals = (a: (boolean | number | string)[], b: (boolean | number | string)[]): boolean =>
        a.length === b.length && a.every((value, index) => value === b[index]);

    /**
     * Returns a one-based range array ([1, 2, ..., length]).
     * @param length Length or last value of range array.
     * @returns Range array.
     */
    public static readonly rangeArray = (length: number): number[] => {
        const result = [];
        for (let i = 1; i <= length; i++) {
            result.push(i);
        }
        return result;
    };

    /**
     * Converts linear index to subscript.
     * @param dimension Dimensions of multidimensional array ([line, column, page, block, ...]).
     * @param index Zero-based linear index.
     * @returns One-based subscript ([line, column, page, block, ...]).
     */
    public static readonly linearIndexToSubscript = (dimension: number[], index: number): number[] =>
        dimension.map((dim, i) => (Math.floor(index / dimension.slice(0, i).reduce((p, c) => p * c, 1)) % dim) + 1);

    /**
     * Converts subscript to linear index.
     * @param dimension Dimensions of multidimensional array ([lines, columns, pages, blocks, ...]).
     * @param subscript One-based subscript ([line, column, page, block, ...]).
     * @returns Zero-based linear index.
     */
    public static readonly subscriptToLinearIndex = (dimension: number[], subscript: number[]): number =>
        subscript.reduce((p, c, i) => p + (c - 1) * dimension.slice(0, i).reduce((p, c) => p * c, 1), 0);

    /**
     * Converts a linear index to presentation row/column coordinates.
     * @param row Row dimension.
     * @param column Column dimension.
     * @param index Zero-based linear index.
     * @returns Presentation coordinates ([row, column]), with rows grouped by page.
     */
    public static readonly linearIndexToMultiArrayRowColumn = (row: number, column: number, index: number): [number, number] => MultiArrayStorage.linearIndexToRowColumn(row, column, index);

    /**
     * Converts array subscripts to presentation row/column coordinates.
     * @param dimension MultiArray dimension.
     * @param subscript Subscript.
     * @returns Presentation coordinates ([row, column]), with rows grouped by page.
     */
    public static readonly subscriptToMultiArrayRowColumn = (dimension: number[], subscript: number[]): [number, number] => {
        const index = subscript.reduce((p, c, i) => p + (c - 1) * dimension.slice(0, i).reduce((p, c) => p * c, 1), 0);
        return MultiArrayStorage.linearIndexToRowColumn(dimension[0], dimension[1], index);
    };

    /**
     * Converts presentation row/column coordinates to a column-major linear index.
     * @param dimension MultiArray dimension (can be only the two first dimensions)
     * @param i Zero-based presentation row, including preceding pages.
     * @param j Zero-based column within the page.
     * @returns Linear index
     */
    public static readonly rowColumnToLinearIndex = (dimension: number[], i: number, j: number): number =>
        Math.floor(i / dimension[0]) * dimension[0] * dimension[1] + j * dimension[0] + (i % dimension[0]);

    /**
     * Convert presentation row/column coordinates to MATLAB-style subscripts.
     *
     * @param dimension Logical array dimensions.
     * @param i Zero-based presentation row, including preceding pages.
     * @param j Zero-based column within the page.
     * @returns One-based logical subscript list.
     */
    public static readonly rowColumnToSubscript = (dimension: number[], i: number, j: number): number[] => {
        const index = MultiArray.rowColumnToLinearIndex(dimension, i, j);
        return dimension.map((dim, i) => (Math.floor(index / dimension.slice(0, i).reduce((p, c) => p * c, 1)) % dim) + 1);
    };

    /**
     * Compute stride vector (column-major order).
     * Example: [3,4,2] → [1, 3, 12]
     */
    public static readonly computeStrides = (dim: number[]): number[] => {
        const strides = new Array(dim.length);
        let stride = 1;
        for (let i = 0; i < dim.length; i++) {
            strides[i] = stride;
            stride *= dim[i];
        }
        return strides;
    };

    /**
     * Return the internal page stride after a dimension.
     *
     * @param M Source array.
     * @param dim Zero-based dimension index.
     * @returns Product of dimensions after `dim`.
     */
    public static readonly getStride = (M: MultiArray, dim: number): number => M.dimension.slice(dim + 1).reduce((p, c) => p * c, 1);

    /**
     * Return a 2-D page slice from an N-D array.
     *
     * @param M Source array.
     * @param pageIndex Zero-based page index.
     * @returns 2-D numeric page data.
     */
    public static readonly pageSlice = (M: MultiArray, pageIndex: number): ComplexType[][] => {
        const dim = M.dimension;
        if (dim.length <= 2) return MultiArrayStorage.mapRows(M, (row) => MultiArrayStorage.mapVector(row, (value) => MultiArray.numericElement(value, 'pageSlice')));

        const [rows, cols] = dim.slice(-2);
        const totalPages = dim.slice(0, -2).reduce((a, b) => a * b, 1);
        if (pageIndex >= totalPages) {
            throw new RangeError(`pageSlice: invalid page index ${pageIndex}/${totalPages}`);
        }

        const flat = MultiArray.flatten(M).map((value) => MultiArray.numericElement(value, 'pageSlice'));
        const offset = pageIndex * rows * cols;

        const page: ComplexType[][] = [];
        for (let i = 0; i < rows; i++) {
            const row: ComplexType[] = [];
            for (let j = 0; j < cols; j++) {
                row.push(flat[offset + i + j * rows]);
            }
            page.push(row);
        }

        return page;
    };

    /**
     * Replace a 2-D page inside an N-D array.
     *
     * @param M Target array.
     * @param pageIndex Zero-based page index.
     * @param pageData Replacement page values.
     */
    public static readonly setPage = (M: MultiArray, pageIndex: number, pageData: ComplexType[][]): void => {
        const [rows, cols, ...tail] = M.dimension;
        const totalPages = tail.reduce((a, b) => a * b, 1) || 1;
        if (pageIndex >= totalPages) throw new RangeError(`setPage: invalid page index ${pageIndex}/${totalPages}`);
        for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) M.array[pageIndex * rows * cols + c * rows + r] = pageData[r][c];
    };

    /**
     * Flatten array content in MATLAB column-major logical order.
     *
     * @param arr Source array.
     * @returns Linear element array with `prod(size(arr))` entries.
     */
    public static readonly toFlatArray = (arr: MultiArray): ComplexType[] => {
        const dims = arr.dimension;
        const total = dims.reduce((p, c) => p * c, 1);
        const out: ComplexType[] = new Array(total);
        for (let lin = 0; lin < total; lin++) {
            /* Presentation coordinates are retained only for the historical diagnostic. */
            const [row, col] = MultiArray.linearIndexToMultiArrayRowColumn(dims[0], dims[1], lin);
            const element = MultiArrayStorage.getLinear(arr, lin);
            /* Report undefined linear slots using the existing presentation-coordinate message. */
            if (typeof element === 'undefined') {
                throw new Error(`toFlatArray: missing element at linear ${lin} -> array[${row}][${col}] is undefined.`);
            }
            out[lin] = MultiArray.numericElement(element, 'toFlatArray');
        }
        return out;
    };

    /**
     * Reconstruct backing storage from a MATLAB column-major linear vector.
     *
     * @param arr Target array whose dimensions define the output shape.
     * @param flat Linear values to place into `arr`.
     */
    public static readonly fromFlatArray = (arr: MultiArray, flat: ComplexType[]): void => {
        const total = arr.dimension.reduce((p, c) => p * c, 1);
        if (flat.length !== total) throw new Error(`fromFlatArray: length mismatch (flat ${flat.length} vs expected ${total}).`);
        // Preserve the characterized allocation for an empty higher dimension.
        const allocated =
            arr.dimension[0] *
            Math.max(
                1,
                arr.dimension.slice(2).reduce((p, c) => p * c, 1),
            ) *
            arr.dimension[1];
        if (!Array.isArray(arr.array) || MultiArrayStorage.logicalLength(arr) !== allocated) arr.array = new Array<ElementType>(allocated).fill(undefined);
        for (let i = 0; i < total; i++) MultiArrayStorage.setLinear(arr, i, flat[i]);
    };

    /**
     * Check if two MultiArrays have the same shape, or if they are identical
     * except for one dimension d where both have size 3.
     *
     * Returns true if either:
     *  - A.dimension equals B.dimension (exact match), or
     *  - there exists an index d such that A.dimension[d] === 3 and B.dimension[d] === 3
     *    and for every i !== d we have A.dimension[i] === B.dimension[i].
     *
     * This matches the requirement of cross(A,B) where the operation dimension
     * must have length 3 while all other dimensions must match.
     * @param A Left array.
     * @param B Right array.
     * @returns `true` when shapes match or only a length-3 operation dimension differs.
     */
    public static readonly sameSizeExcept = (A: MultiArray, B: MultiArray): boolean => {
        const ad = A.dimension;
        const bd = B.dimension;
        if (ad.length !== bd.length) return false;
        /* exact match */
        let allEqual = true;
        for (let i = 0; i < ad.length; i++) {
            if (ad[i] !== bd[i]) {
                allEqual = false;
                break;
            }
        }
        if (allEqual) return true;
        /* Try each dimension as the candidate operation dimension (must be 3 in both) */
        for (let d = 0; d < ad.length; d++) {
            if (ad[d] === 3 && bd[d] === 3) {
                let ok = true;
                for (let i = 0; i < ad.length; i++) {
                    if (i === d) continue;
                    if (ad[i] !== bd[i]) {
                        ok = false;
                        break;
                    }
                }
                if (ok) return true;
            }
        }
        return false;
    };

    /**
     * Base method of the ind2sub function. Returns dimension.length + 1
     * dimensions. If the index exceeds the dimensions, the last dimension
     * will contain the multiplier of the other dimensions. Otherwise it will
     * be 1.
     * @param dimension Array of dimensions.
     * @param index One-base linear index.
     * @returns One-based subscript ([line, column, page, block, ...]).
     */
    public static readonly ind2subNumber = (dimension: number[], index: number): number[] => {
        dimension = [...dimension, index + 1];
        return dimension.map((dim, i) => Math.floor((index - 1) / dimension.slice(0, i).reduce((p, c) => p * c, 1)) % dim).map((d) => d + 1);
    };

    /**
     * Returns the number of elements in M.
     * @param M Multidimensional array.
     * @returns Number of elements in M.
     */
    public static readonly linearLength = (M: MultiArray): number => MultiArrayStorage.logicalLength(M);

    /**
     * Get dimension at index d of MultiArray M
     * @param M MultiArray.
     * @param d Zero-based dimension index.
     * @returns Dimension d.
     */
    public static readonly getDimension = (M: MultiArray, d: number): number => (d < M.dimension.length ? M.dimension[d] : 1);

    /**
     * Remove singleton tail of dimension array in place.
     * @param dimension Dimension array.
     */
    public static readonly removeSingletonTail = (dimension: number[]): void => {
        let i = dimension.length - 1;
        while (dimension[i] === 1 && i > 1) {
            dimension.pop();
            i--;
        }
    };

    /**
     * Append singleton tail of dimension array in place.
     * @param dimension Dimension array.
     * @param length Resulting length of dimension array.
     */
    public static readonly appendSingletonTail = (dimension: number[], length: number): void => {
        if (length > dimension.length) {
            dimension.push(...new Array(length - dimension.length).fill(1));
        }
    };

    /**
     * Find first non-single dimension.
     * @param M MultiArray.
     * @returns First non-single dimension of `M`.
     */
    // public static readonly firstNonSingleDimension = (M: MultiArray): number => {
    //     const first = M.dimension.findIndex((d) => d !== 1);
    //     return first !== -1 ? first : 0; /* Returns first index if all dimensions is 1. */
    //     // return first !== -1 ? first : M.dimension.length - 1; /* Returns last index if all dimensions is 1. */
    //     // for (let i = 0; i < M.dimension.length; i++) {
    //     //     if (M.dimension[i] !== 1) {
    //     //         return i;
    //     //     }
    //     // }
    //     // return M.dimension.length - 1;
    // }
    public static readonly firstNonSingleDimension = (M: MultiArray): number => {
        /* Treat scalars and arrays with no dimension greater than 1 as dimension 0. */
        if (!M.dimension || M.dimension.length === 0) return 0;
        const idx = M.dimension.findIndex((d) => d > 1);
        return idx >= 0 ? idx : 0;
    };

    /**
     * Creates a MultiArray object from the first row of elements (for
     * parsing purposes).
     * @param row Array of objects.
     * @returns MultiArray with `row` parameter as first line.
     */
    private static readonly linkArrayElementParent = (element: unknown, parent: unknown): void => {
        if (element && typeof element === 'object') {
            (element as ParentLinkedElement).parent = parent;
        }
    };

    public static readonly firstRow = <ELEMENT = Elements>(row: ElementType<ELEMENT>[], iscell?: boolean): MultiArray<ELEMENT> => {
        const result = new MultiArray<ELEMENT>([1, row.length], undefined, iscell);
        result.array = row;
        row.forEach((element) => MultiArray.linkArrayElementParent(element, result));
        return result;
    };

    /**
     * Append a row of elements to a MultiArray object (for parsing
     * purposes).
     * @param M MultiArray.
     * @param row Array of objects to append as row of MultiArray.
     * @returns MultiArray with row appended.
     */
    public static readonly appendRow = <ELEMENT = Elements>(M: MultiArray<ELEMENT>, row: ElementType<ELEMENT>[]): MultiArray<ELEMENT> => {
        row.forEach((element) => MultiArray.linkArrayElementParent(element, M));
        const oldRows = M.dimension[0],
            columns = M.dimension[1],
            old = M.array;
        const previousLengths = MultiArrayStorage.rowLengths(M);
        const extent = Math.max(columns, row.length, oldRows ? Math.ceil(old.length / oldRows) : 0);
        const data = new Array<ElementType<ELEMENT>>((oldRows + 1) * extent);
        for (let c = 0; c < extent; c++) {
            for (let r = 0; r < oldRows; r++) if (c * oldRows + r in old) data[c * (oldRows + 1) + r] = old[c * oldRows + r];
            if (c in row) data[c * (oldRows + 1) + oldRows] = row[c];
        }
        M.dimension[0]++;
        M.array = data;
        if (previousLengths || row.length !== columns) MultiArrayStorage.recordRowLengths(M, [...(previousLengths ?? new Array(oldRows).fill(columns)), row.length]);
        return M;
    };

    /**
     * Unparse MultiArray.
     * @param M MultiArray object.
     * @returns String of unparsed MultiArray.
     */
    public static readonly unparse = (M: MultiArray, interpreter: RuntimeDisplay, _parentPrecedence = 0): string => {
        const unparseRows = (row: VectorRef<ElementType>) => MultiArrayStorage.mapVector(row, (value) => interpreter.Unparse(value)).join() + ';\n';
        let arraystr: string = '';
        if (M.dimension.reduce((p, c) => p * c, 1) === 0) {
            return `${M.isCell ? '{ }' : '[ ]'}(${M.dimension.join('x')})`;
        }
        if (M.dimension.length > 2) {
            let result = '';
            for (let p = 0; p < MultiArrayStorage.rowCount(M); p += M.dimension[0]) {
                arraystr = MultiArrayStorage.mapRows(M, unparseRows, p, p + M.dimension[0]).join('');
                arraystr = arraystr.substring(0, arraystr.length - 2);
                result += `${M.isCell ? '{' : '['}${arraystr}${M.isCell ? '}' : ']'} (:,:,${MultiArray.linearIndexToSubscript(M.dimensionR, p).slice(1).join()})\n`;
            }
            return result;
        } else {
            arraystr = MultiArrayStorage.mapRows(M, unparseRows).join('');
            arraystr = arraystr.substring(0, arraystr.length - 2);
            return `${M.isCell ? '{' : '['}${arraystr}${M.isCell ? '}' : ']'}`;
        }
    };

    /**
     * Create a compact dimension-only string representation.
     *
     * @returns Human-readable array shape.
     */
    public toString(): string {
        return `array ${this.dimension.join('x')}`;
    }

    /**
     * Unparse MultiArray as MathML language.
     * @param M MultiArray object.
     * @returns String of unparsed MultiArray in MathML language.
     */
    public static readonly unparseMathML = (M: MultiArray, interpreter: RuntimeDisplay, _parentPrecedence = 0): string => {
        const unparseRows = (row: VectorRef<ElementType>) => `<mtr>${MultiArrayStorage.mapVector(row, (value) => `<mtd>${interpreter.UnparserMathML(value)}</mtd>`).join('')}</mtr>`;
        const buildMrow = (rows: string) =>
            `<mrow><mo fence="true" stretchy="true">${M.isCell ? '{' : '['}</mo><mtable>${rows}</mtable><mo fence="true" stretchy="true">${M.isCell ? '}' : ']'}</mo></mrow>`;
        if (M.dimension.reduce((p, c) => p * c, 1) === 0) {
            return `${buildMrow('<mspace width="0.5em"/>')}<mo fence="true" stretchy="true">(</mo><mn>${M.dimension.join('</mn><mi>&times;</mi><mn>')}</mn><mo fence="true" stretchy="true">)</mo>`;
        }
        if (M.dimension.length > 2) {
            let result = '';
            for (let p = 0; p < MultiArrayStorage.rowCount(M); p += M.dimension[0]) {
                const array = MultiArrayStorage.mapRows(M, unparseRows, p, p + M.dimension[0]).join('');
                const subscript = MultiArray.linearIndexToSubscript(M.dimensionR, p)
                    .slice(1)
                    .map((d) => `<mn>${d}</mn>`)
                    .join('<mo>,</mo>');
                result += `<mtr><mtd><msub>${buildMrow(array)}<mrow><mo fence="true" stretchy="true">(</mo><mo>:</mo><mo>,</mo><mo>:</mo><mo>,</mo>${subscript}<mo fence="true" stretchy="true">)</mo></mrow></msub></mtd></mtr>`;
            }
            return `<mtable>${result}</mtable>`;
        } else {
            return buildMrow(MultiArrayStorage.mapRows(M, unparseRows).join(''));
        }
    };

    /**
     * Converts CharString to MultiArray.
     * @param text CharString.
     * @returns Numeric character-code scalar or row vector.
     */
    public static readonly fromCharString = (text: CharString): ElementType => {
        if (text.length > 0) {
            const result = new MultiArray(text.dimension);
            result.array = text.vector().map((char) => Complex.create(char.charCodeAt(0)));
            result.type = Complex.REAL;
            return MultiArray.MultiArrayToScalar(result);
        } else {
            return MultiArray.emptyArray();
        }
    };

    /**
     * Converts a runtime character string to a row vector of character scalars.
     *
     * This preserves text contents for MATLAB/Octave-style string indexing,
     * unlike `fromCharString`, which converts characters to numeric codes.
     *
     * @param text Character string value.
     * @returns Row vector containing one scalar `CharString` per character.
     */
    public static readonly characterVectorFromCharString = (text: CharString): MultiArray => {
        const result = new MultiArray(text.dimension);
        MultiArrayStorage.writeRow(result, 0, text.toCharacterScalars());
        result.type = CharString.STRING;
        return result;
    };

    /**
     * Rebuild a character string from character-scalar indexing results.
     *
     * @param value Scalar or array result produced from a character vector.
     * @param quote Quote style to preserve.
     * @returns Joined character string.
     */
    public static readonly charStringFromCharacterVectorResult = (value: ElementType, quote: CharString['quote']): CharString => {
        const selected = MultiArray.isInstanceOf(value) ? MultiArray.linearize(value) : [value];
        if (selected.length === 0) {
            return CharString.create('', quote);
        }
        if (!MultiArray.isCharStringList(selected)) {
            throw new EvalError('character string indexing produced a non-character value.');
        }
        return CharString.fromCharacterScalars(selected, quote);
    };

    /**
     * Preserve the legacy flatten sequence: columns, then presentation rows
     * across pages. For N-D values this differs from logical linear indexing.
     * @param M Array to flatten.
     * @returns Elements in the characterized flatten order.
     */
    public static readonly flatten = (M: MultiArray): ElementType[] => {
        if (MultiArrayStorage.rowCount(M) === 0) throw new TypeError("Cannot read properties of undefined (reading 'length')");
        const result: ElementType[] = [];
        for (let p = 0; p < MultiArrayStorage.row(M, 0).length; p++) {
            for (let j = 0; j < MultiArrayStorage.rowCount(M); j++) {
                result.push(MultiArrayStorage.getMatrix(M, j, p));
            }
        }
        return result;
    };

    /**
     * Linearize a `MultiArray` in MATLAB/Octave column-major logical order.
     *
     * The result has independent positions and shares stored payloads. Missing
     * slots are read as undefined, preserving the existing linearize contract.
     *
     * @param M Multidimensional array or scalar value.
     * @returns Elements of `M` in logical linear-index order.
     */
    public static readonly linearize = (M: ElementType): ElementType[] => (M instanceof MultiArray ? MultiArrayStorage.linearValues(M) : [M]);

    /**
     * Returns a empty array (0x0 matrix).
     * @returns Empty array (0x0 matrix).
     */
    public static readonly emptyArray = <ELEMENT = Elements>(iscell?: boolean): MultiArray<ELEMENT> => {
        const result = new MultiArray<ELEMENT>([0, 0]);
        result.isCell = iscell ?? false;
        return result;
    };

    /** Test whether a structural candidate can expose runtime fields. */
    private static readonly isObjectRecord = (value: unknown): value is object => typeof value === 'object' && value !== null;

    /** Test whether a structural field bag can store concrete structure fields. */
    private static readonly isElementRecord = (value: unknown): value is Record<string, StructureFieldElement> =>
        MultiArray.isObjectRecord(value) && !Array.isArray(value) && Object.values(value as Record<string, unknown>).every((item) => item !== null && typeof item !== 'undefined');

    /** Test whether a value is structurally a scalar MATLAB/Octave structure. */
    private static readonly isStructureScalar = (value: unknown): value is RuntimeStructureElement =>
        MultiArray.isObjectRecord(value) && Reflect.get(value, 'type') === MultiArray.STRUCTURE && MultiArray.isElementRecord(Reflect.get(value, 'field'));

    /**
     * Return structure elements from a scalar structure or structure array.
     *
     * @param value Candidate scalar or array.
     * @returns Structure elements, or an empty list for non-structure values.
     */
    private static readonly structureElements = (value: ElementType): RuntimeStructureElement[] => {
        if (MultiArray.isStructureScalar(value)) {
            return [value];
        }
        if (value instanceof MultiArray && !value.isCell) {
            const elements = MultiArray.linearize(value);
            if (elements.length === 0 || !elements.every(MultiArray.isStructureScalar)) {
                return [];
            }
            return elements;
        }
        return [];
    };

    /** Convert an optional structure-field assignment value to concrete storage. */
    private static readonly structureFieldValue = (value?: ElementType): StructureFieldElement => value ?? MultiArray.emptyArray();

    /** Return sorted field names for a structure scalar or array. */
    private static readonly structureFieldNames = (value: ElementType): string[] => Object.keys(MultiArray.structureElements(value)[0]?.field ?? {}).sort();

    /**
     * Create and validate a runtime structure through the decoupled factory.
     *
     * @param field Field map or nested field path.
     * @returns Validated structure scalar.
     */
    private static readonly createStructureValue = (field: Record<string, StructureFieldElement> | string[]): RuntimeStructureElement => {
        const result = RuntimeValue.createStructure(field);
        if (!MultiArray.isStructureScalar(result)) {
            throw new Error('runtime structure factory returned an invalid structure value.');
        }
        return result;
    };

    /** Create an empty scalar structure carrying a set of top-level fields. */
    private static readonly createEmptyStructureWithFields = (fields: string[]): RuntimeStructureElement => {
        const result = MultiArray.createStructureValue({});
        fields.forEach((field) => {
            result.field[field] = MultiArray.emptyArray();
        });
        return result;
    };

    /** Copy empty-structure schema metadata to empty selection results. */
    private static readonly preserveEmptyStructureSchema = (source: MultiArray, result: MultiArray): MultiArray => {
        if (MultiArray.isEmpty(result) && !result.isCell && Array.isArray(source.emptyStructureFields)) {
            result.type = MultiArray.STRUCTURE;
            result.emptyStructureFields = source.emptyStructureFields.slice();
        }
        return result;
    };

    /** Test whether a linearized value list contains only character scalars. */
    private static readonly isCharStringList = (values: ElementType[]): values is CharString[] => values.length > 0 && values.every((value) => CharString.isInstanceOf(value));

    /**
     * Create an empty structure value that mirrors a reference field schema.
     *
     * @param reference Structure whose field names should be copied.
     * @returns New structure with each field initialized to `[]`.
     */
    private static readonly cloneStructureFields = (reference: RuntimeStructureElement): StructureFieldElement => {
        const result = MultiArray.createStructureValue({});
        Object.keys(reference.field).forEach((key) => {
            result.field[key] = MultiArray.emptyArray();
        });
        return result;
    };

    /**
     * Collect values reached by a nested structure field path.
     *
     * Structure arrays expand to one collected value per element, preserving
     * linear order. Missing fields and non-structure intermediates use the
     * common MATLAB-like dot-indexing diagnostic.
     *
     * @param value Structure scalar or array to read.
     * @param field Field path to resolve.
     * @returns Values reached by the path.
     */
    private static readonly structureCollectFieldPath = (value: ElementType, field: string[]): ElementType[] => {
        if (field.length === 0) {
            return [value];
        }
        const elements = MultiArray.structureElements(value);
        if (elements.length > 0 && value instanceof MultiArray) {
            return elements.flatMap((structure) => MultiArray.structureCollectFieldPath(structure, field));
        }
        if (MultiArray.isStructureScalar(value)) {
            const nested = value.field[field[0]];
            if (typeof nested === 'undefined') {
                throw new EvalError(MultiArray.invalidStructureReferenceMessage);
            }
            return field.length === 1 ? [nested] : MultiArray.structureCollectFieldPath(nested, field.slice(1));
        }
        throw new EvalError(MultiArray.invalidStructureReferenceMessage);
    };

    /**
     * Read a structure field path and collapse a single collected value.
     *
     * @param value Structure scalar or array to read.
     * @param field Field path to resolve.
     * @returns The scalar field value, or a row vector for comma-list fields.
     */
    private static readonly getStructureField = (value: ElementType, field: string[]): ElementType => {
        const values = MultiArray.structureCollectFieldPath(value, field);
        return values.length === 1 ? values[0] : MultiArray.toRowVector(values);
    };

    /**
     * Assign a structure field path inside a scalar or every element of an array.
     *
     * Missing or empty intermediate fields are promoted to empty structures so
     * chained assignments such as `S(2).b(3).c = value` can create the path
     * incrementally while preserving the parent structure-array schema.
     *
     * @param target Structure scalar or structure array to mutate.
     * @param field Field path to assign.
     * @param value Value to store, or `[]` when omitted.
     */
    private static readonly structureAssignFieldPath = (target: ElementType, field: string[], value?: ElementType): void => {
        if (target instanceof MultiArray) {
            const elements = MultiArray.structureElements(target);
            if (elements.length === 0) {
                throw new EvalError(MultiArray.invalidStructureReferenceMessage);
            }
            elements.forEach((structure) => MultiArray.structureAssignFieldPath(structure, field, value));
            return;
        }
        if (!MultiArray.isStructureScalar(target) || field.length === 0) {
            throw new EvalError(MultiArray.invalidStructureReferenceMessage);
        }
        if (field.length === 1) {
            target.field[field[0]] = MultiArray.structureFieldValue(value);
            return;
        }
        const head = field[0];
        const nested = target.field[head];
        if (typeof nested === 'undefined' || MultiArray.isEmpty(nested)) {
            target.field[head] = MultiArray.cloneStructureFields(target);
        } else if (!MultiArray.isStructureScalar(nested) && MultiArray.structureElements(nested).length === 0) {
            throw new EvalError(MultiArray.invalidStructureReferenceMessage);
        }
        MultiArray.structureAssignFieldPath(target.field[head], field.slice(1), value);
    };

    /**
     * Complete a structure array with one top-level field.
     *
     * MATLAB structure arrays share a field schema. This helper fills only
     * missing fields, deliberately preserving values that may already have
     * been written into selected elements during indexed assignment.
     *
     * @param M Structure array to mutate.
     * @param field Top-level field to ensure.
     */
    private static readonly setEmptyStructureField = (M: MultiArray, field: string): void => {
        const elements = MultiArray.structureElements(M);
        if (elements.length === 0) {
            throw new EvalError(MultiArray.invalidStructureReferenceMessage);
        }
        if (!M.isCell) {
            elements.forEach((structure) => {
                if (!RuntimeValue.hasOwnField(structure.field, field)) {
                    structure.field[field] = MultiArray.emptyArray();
                }
            });
        }
    };

    private static readonly blankValueForExpansion = (reference?: ElementType): ElementType => {
        if (MultiArray.isStructureScalar(reference)) {
            return MultiArray.cloneStructureFields(reference);
        }
        if (RuntimeValue.isClassInstance(reference)) {
            return RuntimeValue.copy(reference);
        }
        if (CharString.isInstanceOf(reference)) {
            return CharString.create(' ', reference.quote);
        }
        return Complex.zero();
    };

    /**
     * Convert scalar to MultiArray with aditional test if it is MultiArray.
     * @param value Scalar or array candidate.
     * @param test Whether an existing `MultiArray` should be preserved.
     * @returns Existing array or scalar wrapped in a 1-by-1 array.
     */
    private static readonly scalarToMultiArrayWithTest = (value: ElementType, test: boolean): MultiArray => {
        if (value instanceof MultiArray && test) {
            return value;
        } else {
            const result = new MultiArray([1, 1]);
            MultiArrayStorage.writeRow(result, 0, [value]);
            result.type = value!.type ?? -1;
            return result;
        }
    };

    /**
     * If value is a scalar then convert to a 1x1 MultiArray. If is cell array
     * the cell is put in a 1x1 MultiArray too.
     * @param value MultiArray or scalar.
     * @returns MultiArray 1x1 if value is scalar.
     */
    public static readonly scalarToMultiArray = (value: ElementType): MultiArray => MultiArray.scalarToMultiArrayWithTest(value, !(MultiArray.isInstanceOf(value) && value.isCell));

    /**
     * If value is a scalar then convert to a 1x1 MultiArray. If is common
     * array or cell array returns `value` unchanged.
     * @param value MultiArray or scalar.
     * @returns MultiArray 1x1 if value is scalar.
     */
    public static readonly scalarOrCellToMultiArray = (value: ElementType): MultiArray => MultiArray.scalarToMultiArrayWithTest(value, true);

    /**
     * If `value` parameter is a MultiArray of size 1x1 then returns as scalar.
     * @param value MultiArray or scalar.
     * @returns Scalar value if `value` parameter has all dimensions as singular.
     */
    public static readonly MultiArrayToScalar = (value: ElementType): ElementType => {
        if (value instanceof MultiArray && value.dimension.length === 2 && value.dimension[0] === 1 && value.dimension[1] === 1) {
            return value.array[MultiArrayStorage.rowColumnIndex(value.dimension, 0, 0)];
        } else {
            return value;
        }
    };

    /**
     * If `value` parameter is a non empty MultiArray returns it's first element.
     * Otherwise returns `value` parameter.
     * @param value Scalar or array candidate.
     * @returns First element of a non-empty array, otherwise `value`.
     */
    public static readonly firstElement = (value: ElementType): ElementType => {
        return value instanceof MultiArray && value.dimension.reduce((p: number, c: number) => p * c, 1) > 0 ? value.array[MultiArrayStorage.rowColumnIndex(value.dimension, 0, 0)] : value;
    };

    /**
     * If M is a line vector then return the line of M else return first column of M.
     * @param M Scalar or array candidate.
     * @returns First row for row vectors, first column otherwise.
     */
    public static readonly firstVector = (M: ElementType): ElementType[] => {
        if (M instanceof MultiArray) {
            if (M.dimension[0] === 1) {
                return MultiArray.fromRowVector(M);
            } else {
                return MultiArrayStorage.mapRows(M, (row) => row.data[row.offset + 0 * row.increment]);
            }
        } else {
            return [M];
        }
    };

    /**
     * Copy of MultiArray.
     * @param M MultiArray.
     * @returns Copy of MultiArray.
     */
    public static readonly copy = (M: MultiArray): MultiArray => {
        const result = new MultiArray(M.dimension, undefined, M.isCell);
        result.array = MultiArrayStorage.mapRowOrder(M, (_value, _column, _row, _rowIndex) => ((value) => RuntimeValue.copy(value))(_value));
        result.type = M.type;
        MultiArrayStorage.copyRowLengths(M, result);
        result.emptyStructureFields = M.emptyStructureFields?.slice();
        return result;
    };

    /**
     * Copy this array and its stored runtime values.
     *
     * @returns Copied array preserving generic element type.
     */
    public copy(): MultiArray<ELEMENT> {
        const result = new MultiArray<ELEMENT>(this.dimension, undefined, this.isCell);
        result.array = MultiArrayStorage.mapRowOrder(this, (_value, _column, _row, _rowIndex) => ((value: ElementType<ELEMENT>) => RuntimeValue.copy(value))(_value));
        result.type = this.type;
        MultiArrayStorage.copyRowLengths(this, result);
        result.emptyStructureFields = this.emptyStructureFields?.slice();
        return result;
    }

    /**
     * Convert a `MultiArray` to the scalar truth value used by conditions.
     *
     * MATLAB/Octave conditions are true only when the array is non-empty and
     * every element is logically true. Empty arrays therefore evaluate to
     * false, not true by vacuity.
     *
     * @param M Array to test.
     * @returns Logical scalar truth value.
     */
    public static readonly toLogical = (M: MultiArray): ComplexType => {
        if (M.dimension.some((dim) => dim === 0)) {
            return Complex.false();
        }
        for (let i = 0; i < MultiArrayStorage.rowCount(M); i++) {
            const row = MultiArrayStorage.row(M, i);
            for (let j = 0; j < M.dimension[1]; j++) {
                const value = MultiArray.numericElement(row.data[row.offset + j * row.increment], 'toLogical').toLogical();
                if (Complex.realEquals(value, 0)) {
                    /* if (value.re.eq(0)) { */
                    return Complex.false();
                }
            }
        }
        return Complex.true();
    };

    /**
     * Convert this array to the scalar truth value used by conditions.
     *
     * @returns Logical scalar truth value.
     */
    public toLogical(): ComplexType {
        if (this.dimension.some((dim) => dim === 0)) {
            return Complex.false();
        }
        for (let i = 0; i < MultiArrayStorage.rowCount(this); i++) {
            const row = MultiArrayStorage.row(this, i);
            for (let j = 0; j < this.dimension[1]; j++) {
                const value = MultiArray.numericElement(row.data[row.offset + j * row.increment], 'toLogical').toLogical();
                if (Complex.realEquals(value, 0)) {
                    /* if (value.re.eq(0)) { */
                    return Complex.false();
                }
            }
        }
        return Complex.true();
    }

    /**
     * Expand Multidimensional array dimensions if dimensions in `dim` is greater than dimensions of `M`.
     * If a dimension of `M` is greater than corresponding dimension in `dim` it's unchanged.
     * The array is filled with zeros and is expanded in place.
     * @param M Multidimensional array.
     * @param dim New dimensions.
     */
    public static readonly expand = (M: MultiArray, dim: number[], fill?: ElementType): void => {
        let dimM = M.dimension.slice();
        let dimension = dim.slice();
        if (dimM.length < dimension.length) {
            dimM = dimM.concat(new Array(dimension.length - dimM.length).fill(1));
        }
        if (dimension.length < dimM.length) {
            dimension = dimension.concat(new Array(dimM.length - dimension.length).fill(1));
        }
        const resultDimension = dimension.map((d, i) => Math.max(d, dimM[i]));
        if (MultiArray.arrayEquals(dimM, resultDimension)) {
            return;
        }
        const blankValue: ElementType = fill
            ? MultiArray.blankValueForExpansion(fill)
            : M.isCell
              ? MultiArray.emptyArray()
              : MultiArray.blankValueForExpansion(M.array[MultiArrayStorage.rowColumnIndex(M.dimension, 0, 0)]);
        const result = new MultiArray(resultDimension, blankValue, M.isCell);
        for (let n = 0; n < MultiArray.linearLength(M); n++) {
            const subscriptM = MultiArray.linearIndexToSubscript(M.dimension, n);
            const resultIndex = MultiArray.subscriptToLinearIndex(result.dimension, subscriptM);
            MultiArrayStorage.setLinear(result, resultIndex, MultiArrayStorage.getLinear(M, n));
        }
        MultiArray.removeSingletonTail(result.dimension);
        M.dimension = result.dimension;
        M.array = result.array;
    };

    /**
     * Reshape an array acording dimensions in `dim`.
     * @param M MultiArray.
     * @param dim Result dimensions.
     * @param d Undefined dimension index (optional).
     * @returns
     */
    public static readonly reshape = (M: MultiArray, dim: number[], d: number = -1): MultiArray => {
        const lengthM = M.dimension.reduce((p, c) => p * c, 1);
        const dimension = dim.slice();
        if (d !== -1) {
            dimension[d as number] = 1;
            const restDimension = dimension.reduce((p, c) => p * c, 1);
            if (restDimension <= lengthM && Number.isInteger(lengthM / restDimension)) {
                dimension[d as number] = lengthM / restDimension;
            } else {
                throw new Error(`reshape: SIZE is not divisible by the product of known dimensions (= ${restDimension})`);
            }
        } else {
            const dimensionLength = dimension.reduce((p, c) => p * c, 1);
            if (lengthM !== dimensionLength) {
                throw new Error(`reshape: can't reshape ${M.dimension.join('x')} array to ${dimension.join('x')} array`);
            }
        }
        let result: MultiArray;
        if (M.dimension[0] === dimension[0] && M.dimension[1] === dimension[1]) {
            result = MultiArray.copy(M);
            result.dimension = dimension;
        } else {
            result = new MultiArray(dimension);
            MultiArray.rawMapLinearIndex(M, (element, index) => {
                MultiArrayStorage.setLinear(result, index, element);
                return element;
            });
        }
        result.type = M.type;
        result.isCell = M.isCell;
        MultiArray.removeSingletonTail(result.dimension);
        return result;
    };

    /**
     * Expand range.
     * @param startNode Start of range.
     * @param stopNode Stop of range.
     * @param strideNode Optional stride value.
     * @returns MultiArray of range expanded.
     */
    public static readonly expandRange = (start: ComplexType, stop: ComplexType, stride?: ComplexType | null): MultiArray => {
        const expanded = [];
        const s = stride ? Complex.realToNumber(stride) : 1;
        for (let n = Complex.realToNumber(start), i = 0; s > 0 ? n <= Complex.realToNumber(stop) : n >= Complex.realToNumber(stop); n += s, i++) {
            expanded[i] = Complex.create(n);
        }
        const result = new MultiArray([1, expanded.length]);
        result.array = expanded;
        MultiArray.setType(result);
        return result;
    };

    /**
     * Expand colon to a column vector.
     * @param length
     * @returns
     */
    public static readonly expandColon = (length: number): MultiArray => {
        const result = new MultiArray([length, 1]);
        for (let i = 0; i < length; i++) {
            MultiArrayStorage.writeRow(result, i, [Complex.create(i + 1)]);
        }
        MultiArray.setType(result);
        return result;
    };

    /**
     * Detect whether MultiArray `M` contains any non-zero imaginary part.
     * @param M MultiArray to test.
     * @returns `true` if any element has non-zero imaginary component.
     * `false` otherwise.
     */
    public static readonly haveAnyComplex = (M: MultiArray): boolean => {
        for (let i = 0; i < M.dimension[0]; i++) {
            for (let j = 0; j < M.dimension[1]; j++) {
                if (!Complex.imagIsZero(MultiArray.numericElement(M.array[MultiArrayStorage.rowColumnIndex(M.dimension, i, j)], 'haveAnyComplex'))) return true;
            }
        }
        return false;
    };

    /**
     * Check if subscript is a integer number, convert Complex to
     * number.
     * @param k Index as Complex.
     * @param prefix Optional id reference of object.
     * @returns k as number, if real part is integer greater than 1 and imaginary part is 0.
     */
    public static readonly testInteger = (k: ComplexType, prefix?: string, infix?: string, constraint?: number | [number, number]): number => {
        const throwRangeError = (prefix?: string, infix?: string, postfix?: string): never => {
            throw new RangeError((prefix ? prefix + ': ' : '') + infix + ' must be ' + postfix);
        };
        if (!Complex.realIsInteger(k) || Complex.realLessThan(k, 1)) {
            throwRangeError(prefix, infix, 'either integers greater than or equal 1 or logicals.');
        }
        if (!Complex.imagEquals(k, 0)) {
            throwRangeError(prefix, infix, 'real.');
            throw new RangeError((prefix ? prefix + ': ' : '') + infix + ' must be real.');
        }
        const result = Complex.realToNumber(k);
        const typeOfConstraint = typeof constraint;
        if (typeOfConstraint !== 'undefined') {
            if (typeOfConstraint === 'number') {
                if (result > (constraint as number)) {
                    throwRangeError(prefix, infix, 'less than or equal to ' + (constraint as number) + ' ');
                }
            } else {
                if (result < (constraint as [number, number])[0]) {
                    throwRangeError(prefix, infix, 'greater than or equal to' + (constraint as [number, number])[0] + ' ');
                }
                if (result > (constraint as [number, number][1])) {
                    throwRangeError(prefix, infix, 'less than or equal to' + (constraint as [number, number])[1] + ' ');
                }
            }
        }
        return result;
    };

    /**
     * Check if subscript is a integer number, convert Complex to
     * number.
     * @param k Index as Complex.
     * @param input Optional id reference of object.
     * @returns k as number, if real part is integer greater than 1 and imaginary part is 0.
     */
    public static readonly testIndex = (k: ComplexType, input?: string): number => {
        if (!Complex.realIsInteger(k) || Complex.realLessThan(k, 1)) {
            throw new RangeError(`${input ? `${input}: ` : ``}subscripts must be either integers greater than or equal 1 or logicals.`);
        }
        if (!Complex.imagEquals(k, 0)) {
            throw new RangeError(`${input ? `${input}: ` : ``}subscripts must be real.`);
        }
        return Complex.realToNumber(k);
    };

    /**
     * Check if subscript is a integer number, convert Complex to
     * number, then check if it's less than bound.
     * @param k Index as Complex.
     * @param bound Maximum acceptable value for the index
     * @param dim Dimensions (to generate error message)
     * @param input Optional string to generate error message.
     * @returns Index as number.
     */
    public static readonly testIndexBound = (k: ComplexType, bound: number, dim: number[], input?: string): number => {
        const result = MultiArray.testIndex(k, input);
        if (result > bound) {
            throw new RangeError(`${input ? `${input}: ` : ``}out of bound ${bound} (dimensions are ${dim.join('x')}).`);
        }
        return result;
    };

    /**
     * Converts subscript to linear index. Performs checks and throws
     * comprehensive errors if dimension bounds are exceeded.
     * @param dimension Dimension of multidimensional array ([line, column, page, block, ...]) as number[].
     * @param subscript Subscript ([line, column, page, block, ...]) as a Complex[].
     * @param input Input string to generate error messages (the id of array).
     * @returns linear index.
     */
    public static readonly parseSubscript = (dimension: number[], subscript: ComplexType[], input?: string, interpreter?: RuntimeDisplay): number => {
        /* Converts Complex[] subscript parameter to number[]. */
        const index = subscript.map((i) => MultiArray.testIndex(i, `${input ? input : ''}${interpreter ? '(' + subscript.map((i) => interpreter.Unparse(i)).join() + ')' : ''}`));
        /**
         * Throws comprehensive out of bound error indicating subscript index and bound.
         * @param indexPosition Position of subscript index out of bound.
         * @param bound Bound.
         */
        const throwError = (indexPosition: number, bound: number): void => {
            /**
             * Create notation to denote irrelevant subscripts. Returns `'_,_,_,_'`
             * with `length` `'_'` elements or `'...[x${length}]...'` if length > 4.
             * @param length Length of notation.
             * @returns String notation.
             */
            const irrelevantSubscript = (length: number): string => {
                return length > 4 ? `...[x${length}]...` : new Array(length).fill('_').join();
            };
            const left = irrelevantSubscript(indexPosition);
            const right = irrelevantSubscript(index.length - indexPosition - 1);
            throw new RangeError(
                `${input ? input : ''}(${left}${left ? ',' : ''}${index[indexPosition]}${right ? ',' : ''}${right}): out of bound ${bound} (dimensions are ${dimension.join('x')}).`,
            );
        };
        /* Copy index to indexReduced and remove singleton tail. */
        const indexReduced = index.slice();
        MultiArray.removeSingletonTail(indexReduced);
        if (indexReduced.length > dimension.length) {
            /* Error if indexReduced has more dimensions than dimension parameter. */
            const test = index.map((i, n) => i > dimension[n]);
            const dimFail = test.indexOf(true);
            if (dimFail >= 0) {
                throwError(dimFail, 1);
            }
        }
        let dim: number[];
        if (index.length < dimension.length) {
            /* Copy dimension parameter. */
            dim = dimension.slice();
            /* Test if some index greater than dim. */
            const test = index.map((i, n) => i > dimension[n]);
            const dimFail = test.indexOf(true);
            if (dimFail >= 0) {
                if (dimFail === index.length - 1) {
                    /* Last index is greater than corresponding dimension. Test if it's greater than dimension tail. */
                    const bound = dim.slice(index.length - 1).reduce((p, c) => p * c, 1);
                    if (index[index.length - 1] > bound) {
                        throwError(dimFail, bound);
                    }
                } else {
                    /* Error before last index. */
                    throwError(dimFail, dim[dimFail]);
                }
            }
        } else {
            /* Copy dimension parameter and append 1 until it has the same length of index if necessary. */
            dim = dimension.concat(new Array(index.length - dimension.length).fill(1));
            /* Test if some index greater than dim. */
            const test = index.map((i, n) => i > dimension[n]);
            const dimFail = test.indexOf(true);
            if (dimFail >= 0) {
                throwError(dimFail, dim[dimFail]);
            }
        }
        return indexReduced.reduce((p, c, i) => p + (c - 1) * dimension.slice(0, i).reduce((p, c) => p * c, 1), 0);
    };

    /**
     * Binary operation 'scalar `operation` array'.
     * @param op Binary operation name.
     * @param left Left operand (scalar).
     * @param right Right operand (array).
     * @returns Result of operation.
     */
    public static readonly scalarOpMultiArray = (op: TBinaryOperationName, left: ComplexType, right: MultiArray): MultiArray => {
        const result = new MultiArray(right.dimension);
        result.array = MultiArrayStorage.mapRowOrder(right, (_value, _column, _row, _rowIndex) => ((value) => Complex[op](left, value as ComplexType))(_value));
        MultiArrayStorage.copyRowLengths(right, result);
        MultiArray.setType(result);
        return result;
    };

    /**
     * Binary operation 'array `operation` scalar'.
     * @param op Binary operation name.
     * @param left Left operand (array).
     * @param right Right operaand (scalar).
     * @returns Result of operation.
     */
    public static readonly MultiArrayOpScalar = (op: TBinaryOperationName, left: MultiArray, right: ComplexType): MultiArray => {
        const result = new MultiArray(left.dimension);
        result.array = MultiArrayStorage.mapRowOrder(left, (_value, _column, _row, _rowIndex) => ((value) => Complex[op](value as ComplexType, right))(_value));
        MultiArray.setType(result);
        return result;
    };

    /**
     * Unary left operation.
     * @param op Unary operation name.
     * @param right Operand (array)
     * @returns Result of operation.
     */
    public static readonly leftOperation = (op: TUnaryOperationLeftName, right: MultiArray): MultiArray => {
        const result = new MultiArray(right.dimension);
        result.array = MultiArrayStorage.mapRowOrder(right, (_value, _column, _row, _rowIndex) => ((value) => Complex[op](value as ComplexType))(_value));
        MultiArray.setType(result);
        return result;
    };

    /**
     * Binary element-wise operation with full MATLAB-compatible broadcasting.
     * Supports N-D arrays and row/column vector expansion.
     * @param op Binary operation.
     * @param left Left operand.
     * @param right Right operand.
     * @returns Binary element-wise result.
     */
    public static readonly elementWiseOperation = (op: TBinaryOperationName, left: MultiArray, right: MultiArray): MultiArray => {
        return MultiArray.mapBroadcasted(left, right, `operator ${op}`, (leftValue, rightValue) => Complex[op](leftValue as ComplexType, rightValue as ComplexType));
    };

    /**
     * Map two arrays with MATLAB/Octave singleton expansion.
     *
     * The callback receives values in logical linear order while this helper
     * translates broadcasted subscripts to canonical column-major positions.
     * Use it when an operation is element-wise but not
     * necessarily one of the `Complex` dispatcher names.
     *
     * @param left Left operand.
     * @param right Right operand.
     * @param diagnosticName Name used in nonconformance diagnostics.
     * @param callback Element mapper.
     * @returns Broadcasted mapping result.
     */
    public static readonly mapBroadcasted = (left: MultiArray, right: MultiArray, diagnosticName: string, callback: (left: ElementType, right: ElementType) => ElementType): MultiArray => {
        const execution = MultiArray.mapBroadcastedElements(left, right, diagnosticName);
        let next = execution.next();
        while (!next.done) {
            let value: ElementType;
            try {
                value = callback(next.value.left, next.value.right);
            } catch (error) {
                next = execution.throw(error);
                continue;
            }
            next = execution.next(value);
        }
        return next.value;
    };
    /** @internal Retain native broadcasting order without replaying mapped callbacks. */
    public static *mapBroadcastedElements(left: MultiArray, right: MultiArray, diagnosticName: string): Generator<{ left: ElementType; right: ElementType }, MultiArray, ElementType> {
        const leftDim = left.dimension.slice();
        const rightDim = right.dimension.slice();
        const maxDim = Math.max(leftDim.length, rightDim.length);
        while (leftDim.length < maxDim) leftDim.push(1);
        while (rightDim.length < maxDim) rightDim.push(1);

        const resultDim = new Array<number>(maxDim);
        const leftBroadcast = new Array<boolean>(maxDim);
        const rightBroadcast = new Array<boolean>(maxDim);
        for (let i = 0; i < maxDim; i++) {
            const ld = leftDim[i];
            const rd = rightDim[i];
            if (ld === rd) {
                resultDim[i] = ld;
                leftBroadcast[i] = rightBroadcast[i] = false;
            } else if (ld === 1) {
                resultDim[i] = rd;
                leftBroadcast[i] = true;
                rightBroadcast[i] = false;
            } else if (rd === 1) {
                resultDim[i] = ld;
                leftBroadcast[i] = false;
                rightBroadcast[i] = true;
            } else {
                throw new EvalError(`${diagnosticName}: nonconformant arguments (op1 is ${leftDim.join('x')}, op2 is ${rightDim.join('x')}).`);
            }
        }

        const leftStrides = MultiArray.computeStrides(leftDim);
        const rightStrides = MultiArray.computeStrides(rightDim);
        const resultStrides = MultiArray.computeStrides(resultDim);
        const totalElements = resultDim.reduce((a, b) => a * b, 1);
        const result = new MultiArray(resultDim);
        // Shape/strides stay fixed during callbacks; replacement storage stays live.
        const leftStorage = {
            get array() {
                return left.array;
            },
            dimension: leftDim,
        };
        const rightStorage = {
            get array() {
                return right.array;
            },
            dimension: rightDim,
        };

        for (let n = 0; n < totalElements; n++) {
            let leftIndexLinear = 0;
            let rightIndexLinear = 0;
            for (let d = 0; d < maxDim; d++) {
                const coord = Math.floor(n / resultStrides[d]) % resultDim[d];
                const lcoord = leftBroadcast[d] ? 0 : coord;
                const rcoord = rightBroadcast[d] ? 0 : coord;
                leftIndexLinear += lcoord * leftStrides[d];
                rightIndexLinear += rcoord * rightStrides[d];
            }

            result.array[n] = yield {
                left: MultiArrayStorage.getLinear(leftStorage, leftIndexLinear),
                right: MultiArrayStorage.getLinear(rightStorage, rightIndexLinear),
            };
        }
        MultiArray.setType(result);
        return result;
    }

    /**
     * Calls a defined callback function on each element of an MultiArray,
     * and returns an MultiArray that contains the results.
     * @param M MultiArray.
     * @param callback Callback function.
     * @returns A new MultiArray with each element being the result of the callback function.
     */
    public static readonly rawMap = (M: MultiArray, callback: (element: ElementType, columnIndex: number, row: VectorRef<ElementType>) => ElementType): MultiArray => {
        const result = new MultiArray(M.dimension);
        result.array = MultiArrayStorage.mapRowOrder(M, (value, column, row) => callback(value, column, row));
        MultiArray.setType(result);
        return result;
    };

    /**
     * Calls a defined callback function on each element of an MultiArray,
     * and returns an MultiArray that contains the results. Pass indices
     * to callback function. The index parameter is the array linear index
     * of element parameter.
     * @param M MultiArray
     * @param callback Callback function.
     * @returns A new MultiArray with each element being the result of the callback function.
     */
    public static readonly rawMapRowColumn = (M: MultiArray, callback: (element: ElementType, i: number, j: number) => ElementType): MultiArray => {
        const result = new MultiArray(M.dimension);
        result.array = MultiArrayStorage.mapRowOrder(M, (value, column, _row, rowIndex) => callback(value, rowIndex, column));
        MultiArray.setType(result);
        return result;
    };

    /**
     * Calls a defined callback function on each element of an MultiArray,
     * and returns an MultiArray that contains the results. Pass indices
     * to callback function. The index parameter is the array linear index
     * of element parameter.
     * @param M MultiArray.
     * @param callback Callback function.
     * @returns A new MultiArray with each element being the result of the callback function.
     */
    public static readonly rawMapLinearIndex = (M: MultiArray, callback: (element: ElementType, index: number, i?: number, j?: number) => ElementType): MultiArray => {
        const result = new MultiArray(M.dimension);
        result.array = MultiArrayStorage.mapRowOrder(M, (value, column, _row, rowIndex) =>
            callback(value, MultiArray.rowColumnToLinearIndex(M.dimension, rowIndex, column), rowIndex, column),
        );
        MultiArray.setType(result);
        return result;
    };

    /**
     * Calls a defined callback function on each element of an MultiArray,
     * along a specified dimension, and returns an MultiArray that contains
     * the results. Pass dimension index and MultiArray row and column to
     * callback function.
     * @param dimension Dimension to map.
     * @param M MultiArray
     * @param callback Callback function.
     * @returns A new MultiArray with each element being the result of the callback function.
     */
    public static readonly alongDimensionMap = (dimension: number, M: MultiArray, callback: (element: ElementType, d: number, i: number, j: number) => ElementType): MultiArray => {
        const result = new MultiArray(M.dimension);
        if (dimension >= M.dimension.length) {
            result.array = MultiArrayStorage.mapRowOrder(M, (_value, _column, _row, i) => ((element, j) => callback(element, 0, i, j))(_value, _column));
        } else {
            const subscriptC = M.dimension.slice();
            subscriptC[dimension] = 1;
            const length = subscriptC.reduce((p, c) => p * c, 1);
            const range = subscriptC.map((s) => MultiArray.rangeArray(s));
            for (let n = 0; n < length; n++) {
                for (let d = 1; d <= M.dimension[dimension]; d++) {
                    const args = range.slice();
                    args[dimension] = [d];
                    const subscriptM = MultiArray.linearIndexToSubscript(subscriptC, n).map((s, r) => args[r][s - 1]);
                    const [i, j] = MultiArray.subscriptToMultiArrayRowColumn(M.dimension, subscriptM);
                    result.array[MultiArrayStorage.rowColumnIndex(result.dimension, i, j)] = callback(
                        M.array[MultiArrayStorage.rowColumnIndex(M.dimension, i, j)],
                        subscriptM[dimension] - 1,
                        i,
                        j,
                    );
                }
            }
        }
        MultiArray.setType(result);
        return result;
    };

    /**
     *
     * @param M
     * @param DIM
     * @returns
     */
    public static readonly sizeAlongDimension = (M: MultiArray, DIM?: ElementType): number => {
        const dim = typeof DIM !== 'undefined' ? Complex.realToNumber(MultiArray.firstElement(DIM) as ComplexType) - 1 : Math.max(0, MultiArray.firstNonSingleDimension(M));
        return M.dimension[dim];
    };

    /**
     * Returns the element at the given index along the specified dimension.
     * @param M MultiArray instance
     * @param dimension Dimension index (0-based)
     * @param index Index along the dimension (0-based)
     * @returns ElementType
     */
    public static readonly getElementAlongDimension = (M: MultiArray, dimension: number, index: number): ElementType => {
        const dims = M.dimension;
        if (dimension < 0 || dimension >= dims.length) {
            throw new RangeError(`getElementAlongDimension: invalid dimension ${dimension} for array of ${dims.length}D`);
        }
        if (index < 0 || index >= dims[dimension]) {
            throw new RangeError(`getElementAlongDimension: index ${index} out of bounds for dimension ${dimension} of size ${dims[dimension]}`);
        }
        /* To construct the access subscripts, we take all indices 1..N, except for the desired dimension. */
        const subscripts = new Array(dims.length).fill(1);
        subscripts[dimension] = index + 1; // +1 because subscript is 1-based in its implementation of subscriptToLinearIndex.
        const linearIndex = MultiArray.subscriptToLinearIndex(dims, subscripts);
        return MultiArrayStorage.getLinear(M, linearIndex);
    };

    /**
     *
     * @param elem
     * @param scalar
     * @returns
     */
    public static readonly divideElementByScalar = (elem: ElementType, scalar: ComplexType): ElementType => {
        if (MultiArray.isInstanceOf(elem)) {
            return MultiArray.rawMap(elem, (el: ElementType) => Complex.rdiv(el as ComplexType, scalar));
        } else {
            return Complex.rdiv(elem as ComplexType, scalar);
        }
    };

    /**
     *
     * @param meanElem
     * @param dim
     * @param d
     * @returns
     */
    public static readonly getMeanElementForPosition = (meanElem: ElementType, dim: number, d: number): ElementType => {
        if (MultiArray.isInstanceOf(meanElem)) {
            /* d is 1-based in alongDimensionMap, so we need (d - 1). */
            return MultiArray.getElementAlongDimension(meanElem, dim, d - 1);
        } else {
            return meanElem as ElementType;
        }
    };

    /**
     * Reduce one dimension of MultiArray putting entire dimension in one
     * element of resulting MultiArray as an Array. The resulting MultiArray
     * cannot be unparsed or used as argument of any other method of
     * MultiArray class.
     * @param dimension Dimension to reduce to Array
     * @param M MultiArray to be reduced.
     * @returns MultiArray whose slots contain collected element lines.
     */
    public static readonly reduceToArray = (dimension: number, M: MultiArray): MultiArray<ReducedArrayLine> => {
        if (dimension >= M.dimension.length) {
            const result = new MultiArray<ReducedArrayLine>(M.dimension);
            result.array = MultiArrayStorage.mapRowOrder(M, (_value, _column, _row, _rowIndex) => ((element) => [element])(_value));
            result.type = M.type;
            return result;
        } else {
            const dimResult = M.dimension.slice();
            dimResult[dimension] = 1;
            const result = new MultiArray<ReducedArrayLine>(dimResult);
            const projectedDimension = M.dimension.slice();
            projectedDimension[dimension] = 1;
            const length = projectedDimension.reduce((p, c) => p * c, 1);
            for (let d = 1; d <= M.dimension[dimension]; d++) {
                const args = projectedDimension.map((s) => MultiArray.rangeArray(s));
                args[dimension] = [d];
                for (let n = 0; n < length; n++) {
                    const subscriptM = MultiArray.linearIndexToSubscript(projectedDimension, n).map((s, r) => args[r][s - 1]);
                    const linearM = MultiArray.subscriptToLinearIndex(M.dimension, subscriptM);
                    const [i, j] = MultiArray.linearIndexToMultiArrayRowColumn(M.dimension[0], M.dimension[1], linearM);
                    const [p, q] = MultiArray.linearIndexToMultiArrayRowColumn(result.dimension[0], result.dimension[1], n);
                    if (d === 1) {
                        result.array[MultiArrayStorage.rowColumnIndex(result.dimension, p, q)] = [M.array[MultiArrayStorage.rowColumnIndex(M.dimension, i, j)]];
                    } else {
                        const line = result.array[MultiArrayStorage.rowColumnIndex(result.dimension, p, q)];
                        if (!MultiArray.isReducedArrayLine(line)) {
                            throw new Error('reduceToArray: invalid reduced slot.');
                        }
                        line.push(M.array[MultiArrayStorage.rowColumnIndex(M.dimension, i, j)]);
                    }
                }
            }
            result.type = M.type;
            return result;
        }
    };

    /**
     * Contract MultiArray along `dimension` calling callback. This method is
     * analogous to the JavaScript Array.reduce function.
     * @param dimension Dimension to operate callback and contract.
     * @param M Multidimensional array.
     * @param callback Reduce function.
     * @param initial Optional initial value to set as previous in the first
     * call of callback. If not set the previous will be set to the first
     * element of dimension.
     * @returns Multiarray with `dimension` reduced using `callback`.
     */
    public static readonly reduce = (
        dimension: number,
        M: MultiArray,
        callback: (previous: ElementType, current: ElementType, index?: number) => ElementType,
        initial?: ElementType,
    ): ElementType => {
        if (dimension >= M.dimension.length) {
            return M;
        }
        const dims = M.dimension;
        const dimResult = dims.slice();
        dimResult[dimension] = 1;
        const axisLen = dims[dimension];
        if (!MultiArrayStorage.rowLengths(M) && axisLen > 0) {
            let innerStride = 1;
            for (let k = 0; k < dimension; k++) innerStride *= dims[k];
            let outerCount = 1;
            for (let k = dimension + 1; k < dims.length; k++) outerCount *= dims[k];
            const outerStride = innerStride * axisLen;
            const outLen = innerStride * outerCount;
            const srcArr = M.array;
            const dstArr = new Array<ElementType>(outLen);
            for (let outer = 0, dstBase = 0, srcBase = 0; outer < outerCount; outer++, dstBase += innerStride, srcBase += outerStride) {
                for (let inner = 0; inner < innerStride; inner++) {
                    const n = dstBase + inner;
                    const value = srcArr[srcBase + inner];
                    dstArr[n] = initial ? callback(initial, value, n) : value;
                }
            }
            for (let d = 1; d < axisLen; d++) {
                const dOffset = d * innerStride;
                for (let outer = 0, dstBase = 0, srcBase = dOffset; outer < outerCount; outer++, dstBase += innerStride, srcBase += outerStride) {
                    for (let inner = 0; inner < innerStride; inner++) {
                        const n = dstBase + inner;
                        dstArr[n] = callback(dstArr[n], srcArr[srcBase + inner], n);
                    }
                }
            }
            const result = new MultiArray();
            result.dimension = dimResult;
            MultiArray.appendSingletonTail(result.dimension, 2);
            MultiArray.removeSingletonTail(result.dimension);
            result.array = dstArr;
            MultiArray.setType(result);
            return MultiArray.MultiArrayToScalar(result);
        }
        const result = new MultiArray(dimResult);
        const subscriptC = dims.slice();
        subscriptC[dimension] = 1;
        const length = subscriptC.reduce((p, c) => p * c, 1);
        const args = subscriptC.map((s) => MultiArray.rangeArray(s));
        for (let n = 0; n < length; n++) {
            const subscriptM = MultiArray.linearIndexToSubscript(subscriptC, n).map((s, r) => args[r][s - 1]);
            const linearM = MultiArray.subscriptToLinearIndex(dims, subscriptM);
            const [i, j] = MultiArray.linearIndexToMultiArrayRowColumn(dims[0], dims[1], linearM);
            const [p, q] = MultiArray.linearIndexToMultiArrayRowColumn(result.dimension[0], result.dimension[1], n);
            result.array[MultiArrayStorage.rowColumnIndex(result.dimension, p, q)] = initial
                ? callback(initial, M.array[MultiArrayStorage.rowColumnIndex(dims, i, j)], n)
                : M.array[MultiArrayStorage.rowColumnIndex(dims, i, j)];
        }
        for (let d = 2; d <= axisLen; d++) {
            const subscriptStep = dims.slice();
            subscriptStep[dimension] = 1;
            const stepArgs = subscriptStep.map((s) => MultiArray.rangeArray(s));
            stepArgs[dimension] = [d];
            for (let n = 0; n < length; n++) {
                const subscriptM = MultiArray.linearIndexToSubscript(subscriptStep, n).map((s, r) => stepArgs[r][s - 1]);
                const linearM = MultiArray.subscriptToLinearIndex(dims, subscriptM);
                const [i, j] = MultiArray.linearIndexToMultiArrayRowColumn(dims[0], dims[1], linearM);
                const [p, q] = MultiArray.linearIndexToMultiArrayRowColumn(result.dimension[0], result.dimension[1], n);
                const subscriptP = MultiArray.linearIndexToSubscript(result.dimension, n);
                subscriptP[dimension] = 1;
                const [r, s] = MultiArray.subscriptToMultiArrayRowColumn(result.dimension, subscriptP);
                result.array[MultiArrayStorage.rowColumnIndex(result.dimension, p, q)] = callback(
                    result.array[MultiArrayStorage.rowColumnIndex(result.dimension, r, s)],
                    M.array[MultiArrayStorage.rowColumnIndex(dims, i, j)],
                    n,
                );
            }
        }
        MultiArray.setType(result);
        return MultiArray.MultiArrayToScalar(result);
    };

    /**
     * Return the concatenation of N-D array objects, ARRAY1, ARRAY2, ...,
     * ARRAYN along `dimension` parameter (zero-based).
     * @param dimension Dimension of concatenation.
     * @param fname Function name (for error messages).
     * Empty arrays are neutral when at least one non-empty operand is present,
     * matching MATLAB/Octave concatenation such as `[[], 1]`.
     * @param ARRAY Arrays to concatenate.
     * @returns Concatenated arrays along `dimension` parameter.
     */
    public static readonly concatenate = (dimension: number, fname: string, ...ARRAY: MultiArray[]): MultiArray => {
        const arrays = ARRAY.some((array) => !MultiArray.isEmpty(array)) ? ARRAY.filter((array) => !MultiArray.isEmpty(array)) : ARRAY;
        let classDefinition: { name: string } | undefined;
        let structureFields: string[] | undefined;
        for (const array of arrays) {
            for (const value of MultiArray.linearize(array)) {
                const instanceClassDefinition = RuntimeValue.classDefinitionOfInstance(value);
                if (!classDefinition) {
                    classDefinition = instanceClassDefinition;
                } else if (instanceClassDefinition && instanceClassDefinition !== classDefinition) {
                    throw new Error(`${fname}: object arrays must contain objects of the same class.`);
                }
                if (MultiArray.isStructureScalar(value)) {
                    const fields = MultiArray.structureFieldNames(value);
                    if (!structureFields) {
                        structureFields = fields;
                    } else if (!MultiArray.arrayEquals(fields, structureFields)) {
                        throw new Error(`${fname}: structure arrays must contain structures with the same fields.`);
                    }
                }
            }
        }
        /* Get all ARRAY dimension and set 0 at dimension[dimension] */
        const catDims: number[] = [];
        const dims = arrays.map((array) => {
            const dim = array.dimension.slice();
            MultiArray.appendSingletonTail(dim, dimension + 1);
            catDims.push(dim[dimension]);
            dim[dimension] = 0;
            return dim;
        });
        /* Check if all ARRAY dimensions are equals except for dimension parameter. */
        if (!dims.every((dim) => MultiArray.arrayEquals(dim, dims[0]))) {
            throw new EvalError(`${fname}: dimension mismatch`);
        }
        const resultDim = dims[0].slice();
        resultDim[dimension] = catDims.reduce((p, c) => p + c, 0);
        const result = new MultiArray(resultDim);
        arrays.forEach((array, a) => {
            const shift = catDims.slice(0, a).reduce((p, c) => p + c, 0);
            for (let n = 0; n < MultiArray.linearLength(array); n++) {
                const arrayDim = array.dimension.slice();
                MultiArray.appendSingletonTail(arrayDim, dimension + 1);
                const subscript = MultiArray.linearIndexToSubscript(arrayDim, n);
                subscript[dimension] += shift;
                const [i, j] = MultiArray.subscriptToMultiArrayRowColumn(result.dimension, subscript);
                const [p, q] = MultiArray.linearIndexToMultiArrayRowColumn(array.dimension[0], array.dimension[1], n);
                result.array[MultiArrayStorage.rowColumnIndex(result.dimension, i, j)] = array.array[MultiArrayStorage.rowColumnIndex(array.dimension, p, q)];
            }
        });
        MultiArray.setType(result);
        return result;
    };

    /**
     * Split the MultiArray in the last dimension.
     * @param M
     * @returns
     */
    private static readonly splitLastDimension = (M: MultiArray): MultiArray[] => {
        const count = M.dimension[M.dimension.length - 1],
            length = M.array.length / count;
        return Array.from({ length: count }, (_, i) => {
            const result = new MultiArray(M.dimension.slice(0, -1));
            result.array = M.array.slice(i * length, (i + 1) * length);
            return result;
        });
    };

    /**
     * Shared literal construction. Drivers evaluate each requested element once
     * and provide its expanded comma-list values. Horizontal concatenation runs
     * before the next row, vertical concatenation after all rows; N-D inputs keep
     * the existing page order. Numeric operations and class dispatch stay here.
     * Syntax containers retain legitimate dynamic execution carriers.
     */
    public static *evaluateElements(M: MultiArray, interpreter?: RuntimeEvaluationContext | null): Generator<{ readonly element: ElementType }, ElementType, ElementType[]> {
        const execution = MultiArray.evaluateElementsRetained(M, interpreter);
        let next = execution.next();
        while (!next.done) {
            let values: ElementType[];
            try {
                const request = next.value;
                if ('concatenation' in request) {
                    const value = interpreter?.concatenateOverload?.(request.concatenation, request.values, request.parent);
                    values = value === undefined ? [] : [value as ElementType];
                } else values = yield request;
            } catch (error) {
                next = execution.throw(error);
                continue;
            }
            next = execution.next(values);
        }
        return next.value;
    }
    /** @internal Shared element/concatenation requests for the retained interpreter driver. */
    public static *evaluateElementsRetained(
        M: MultiArray,
        interpreter?: RuntimeEvaluationContext | null,
    ): Generator<
        { readonly element: ElementType } | { readonly concatenation: 'horzcat' | 'vertcat'; readonly values: ElementType[]; readonly parent: MultiArray },
        ElementType,
        ElementType[]
    > {
        if (MultiArray.isEmpty(M)) return M;
        if (M.isCell) {
            const rows: ElementType[][] = [];
            for (const row of MultiArrayStorage.rowReferences(M)) {
                const values: ElementType[] = [];
                for (const element of vectorValues(row)) {
                    const expanded = yield { element };
                    for (const value of expanded) {
                        if (value) value.parent = M;
                        values.push(value);
                    }
                }
                rows.push(values);
            }
            if (rows.length > 1 && rows.some((row) => row.length !== rows[0].length)) throw new EvalError('evaluate: dimension mismatch');
            const result = new MultiArray([rows.length, rows[0]?.length ?? 0], undefined, true);
            MultiArrayStorage.assignRows(result, rows);
            for (const row of rows) for (const element of row) if (element) element.parent = result;
            return result;
        }
        const result = yield* MultiArray.evaluateRecursiveElements(M, interpreter);
        if (!MultiArray.isInstanceOf(result)) return result;
        result.isCell = M.isCell;
        MultiArray.setType(result);
        if (
            result.dimension.length === 2 &&
            result.dimension[0] === 1 &&
            result.dimension[1] === 1 &&
            CharString.isInstanceOf(result.array[MultiArrayStorage.rowColumnIndex(result.dimension, 0, 0)])
        )
            return result.array[MultiArrayStorage.rowColumnIndex(result.dimension, 0, 0)];
        return result;
    }

    private static *evaluateRecursiveElements(
        M: MultiArray,
        interpreter?: RuntimeEvaluationContext | null,
    ): Generator<
        { readonly element: ElementType } | { readonly concatenation: 'horzcat' | 'vertcat'; readonly values: ElementType[]; readonly parent: MultiArray },
        ElementType,
        ElementType[]
    > {
        if (M.dimension.length > 2) {
            const pages: MultiArray[] = [];
            for (const page of MultiArray.splitLastDimension(M)) pages.push(MultiArray.scalarToMultiArray(yield* MultiArray.evaluateRecursiveElements(page, interpreter)));
            return MultiArray.concatenate(M.dimension.length - 1, 'evaluate', ...pages);
        }
        const rows: MultiArray[] = [];
        const overloadedRows: ElementType[] = [];
        for (const row of MultiArrayStorage.rowReferences(M)) {
            const values: ElementType[] = [];
            for (const element of vectorValues(row)) values.push(...(yield { element }));
            const overloaded = values.length > 1 && interpreter?.concatenateOverload ? (yield { concatenation: 'horzcat', values, parent: M })[0] : undefined;
            overloadedRows.push(overloaded as ElementType);
            if (typeof overloaded !== 'undefined') rows.push(MultiArray.scalarToMultiArray(overloaded as ElementType));
            else if (MultiArray.isCharStringList(values) && values.every(CharString.isChar))
                rows.push(MultiArray.scalarToMultiArray(CharString.fromCharacterScalars(values, values[0].quote)));
            else if (values.length === 0) rows.push(new MultiArray([1, 0]));
            else rows.push(MultiArray.concatenate(1, 'evaluate', ...values.map(MultiArray.scalarToMultiArray)));
        }
        if (rows.length === 1 && typeof overloadedRows[0] !== 'undefined') return overloadedRows[0];
        const overloaded = interpreter?.concatenateOverload ? (yield { concatenation: 'vertcat', values: rows.map(MultiArray.MultiArrayToScalar), parent: M })[0] : undefined;
        if (typeof overloaded !== 'undefined') return overloaded as ElementType;
        return MultiArray.concatenate(0, 'evaluate', ...rows);
    }

    /** Synchronous driver for the same element requests used by resumable execution. */
    public static readonly evaluate = (M: MultiArray, interpreter?: RuntimeEvaluationContext | null, scope?: unknown): ElementType => {
        const execution = MultiArray.evaluateElements(M, interpreter);
        let next = execution.next();
        while (!next.done) {
            let values: ElementType[];
            if (!interpreter) values = [next.value.element];
            else {
                interpreter.context.pushCommaListExpansion();
                try {
                    values = interpreter.context.expandCommaSeparatedList(interpreter.Evaluator(next.value.element, scope)) as ElementType[];
                } finally {
                    interpreter.context.popCommaListExpansion();
                }
            }
            next = execution.next(values);
        }
        return next.value;
    };
    /**
     * # MATLAB/Octave Array Indexing - Complete Rules (Concise Specification)
     *
     * This document synthesizes the official rules of MATLAB/Octave array indexing,
     * based on MathWorks documentation and related references. It defines how arrays
     * are accessed, reshaped, and modified under all indexing modes.
     *
     * ## 1. Core Concepts
     *
     * - Arrays use **1-based indexing**.
     * - Storage and traversal follow **column-major order**.
     * - Indexing modes:
     *   - **Linear indexing** (single index)
     *   - **Subscript indexing** (multiple indices)
     *   - **Logical indexing**
     *
     * ## 2. Linear Indexing
     *
     * ```matlab
     * A(k)
     * ```
     *
     * - Treats `A` as a single column vector in column-major order.
     * - Accesses elements sequentially down columns.
     * - Result:
     *   - Same number of elements as index
     *   - Orientation follows index (row vs column)
     *
     * ### Special Case: `(:)`
     *
     * ```matlab
     * A(:)
     * ```
     *
     * - Returns all elements as a **column vector**
     * - Equivalent to full linearization
     *
     * ## 3. Subscript (Multidimensional) Indexing
     *
     * ```matlab
     * A(i,j,k,...)
     * ```
     *
     * - Each index corresponds to one dimension.
     * - Indices may be scalars, vectors, or `:`.
     * - Result size:
     *
     * ```text
     * size(A(i,j,k,...)) = [numel(i), numel(j), numel(k), ...]
     * ```

     *
     * - Colon `:` selects all elements in that dimension.
     *
     * ## 4. Index Vectors and Shape Rules
     *
     * - For `A(id)`:
     *   - Result has same number of elements as `id`
     *   - Orientation follows `A` if both are vectors
     *
     * - For `A(id1,id2)`:
     *   - Result is a matrix of size:
     *
     * ```text
     * [numel(id1), numel(id2)]
     * ```

     *
     * - General case:
     *
     * ```text
     * size = [numel(id1), numel(id2), ..., numel(idn)]
     * ```
     *
     * ## 5. Fewer Indices Than Dimensions (Dimension Folding)
     *
     * If fewer indices are provided than dimensions:
     *
     * ```matlab
     * A(i,j)   % A is N-D
     * ```
     *
     * - MATLAB **folds all remaining dimensions into the last index**.
     * - Equivalent to reshaping:
     *
     * ```matlab
     * reshape(A, dim1, dim2*dim3*...)
     * ```

     *
     * ### Consequences
     *
     * - `A(:, :)` flattens higher dimensions into columns
     * - `A(i,:)` traverses across all higher dimensions
     * - `A(:,j)` does **not** traverse higher dimensions
     *
     * ## 6. Colon Operator (`:`)
     *
     * - Selects full dimension:
     *
     * ```matlab
     * A(:,j)
     * A(i,:)
     * ```
     *
     * - Equivalent to `1:end` in that dimension
     *
     * - Also used to generate ranges:
     *
     * ```matlab
     * a:b
     * a:s:b
     * ```
     *
     * ## 7. Logical Indexing
     *
     * ```matlab
     * A(mask)
     * ```
     *
     * - `mask` is evaluated in **linear order**
     * - Must not exceed `numel(A)`
     * - Result:
     *   - Column vector of selected elements
     *
     * ## 8. The `end` Keyword
     *
     * - Refers to last index of a dimension:
     *
     * ```matlab
     * A(end)
     * A(1:end)
     * A(:,end)
     * ```
     *
     * - Evaluated independently per dimension
     *
     * ## 9. Indexed Assignment
     *
     * ```matlab
     * A(I) = B
     * ```
     *
     * ### Rules
     *
     * - If `B` is scalar → scalar expansion
     * - Otherwise:
     *
     * ```text
     * numel(B) == numel(I)
     * ```
     *
     * - Indices may be repeated (last assignment wins)
     * - Colon selects full dimension
     *
     * ## 10. Deletion via Empty Array
     *
     * ```matlab
     * A(I) = []
     * ```
     *
     * ### Rules
     *
     * - Removes elements along **one dimension only**
     * - Valid when indexing selects:
     *   - Entire rows
     *   - Entire columns
     *   - Entire slices of a single dimension
     *
     * - Invalid if assignment would produce irregular shape
     *
     * ## 11. Array Expansion
     *
     * ```matlab
     * A(10) = 5
     * ```
     *
     * - Array automatically grows
     * - Missing elements filled with default values (e.g., `0`)
     *
     * ## 12. Linear vs Subscript Distinction
     *
     * ```matlab
     * A(2)    % linear
     * A(2,:)  % subscript
     * ```
     *
     * - These operations are **fundamentally different**
     * - Linear indexing ignores dimensions
     * - Subscript indexing respects dimensional structure
     *
     * ## 13. Evaluation Order
     *
     * 1. Index expressions evaluated
     * 2. Converted to subscripts or linear indices
     * 3. Bounds checked
     * 4. Elements accessed or assigned
     *
     * ## 14. Key Behavioral Summary
     *
     * - Column-major order governs all indexing
     * - `(:)` always returns a column vector
     * - Logical indexing returns column vectors
     * - Subscript indexing defines output shape explicitly
     * - Fewer indices ⇒ dimension folding
     * - Assignment enforces size compatibility or scalar expansion
     * - Deletion is restricted to one dimension
     *
     * ## 15. MathJSLab Engine Implementation Notes
     *
     * This section documents how the MathJSLab engine concretely implements
     * the indexing semantics described above. While fully aligned with MATLAB
     * behavior, the engine introduces a **unified linear-index pipeline**
     * to simplify execution and ensure consistency across all operations.
     *
     * ### 15.1 Unified Index Resolution
     *
     * All indexing modes (linear, subscript, logical) are internally reduced to:
     *
     * ```text
     * → a list of 0-based linear indices
     * ```
     *
     * This is performed by:
     *
     * ```ts
     * resolveLinearIndices(...)
     * ```
     *
     * Responsibilities:
     * - Detect logical vs numeric indexing
     * - Normalize scalar logicals (`true` → `[1]`, `false` → `[]`)
     * - Delegate numeric interpretation to:
     *   - `computeIndexingStructure`
     *   - `iterateWithLinearIndex`
     *
     * This guarantees a **single source of truth** for index resolution.
     *
     *
     * ### 15.2 Index Normalization Pipeline
     *
     * The engine separates indexing into three distinct phases:
     *
     * 1. **Structure normalization**
     *    ```ts
     *    computeIndexingStructure(...)
     *    ```
     *    - Expands missing dimensions with `:`
     *    - Linearizes all index arguments
     *    - Computes total iteration size
     *
     * 2. **Index evaluation**
     *    ```ts
     *    iterateWithLinearIndex(...)
     *    ```
     *    - Resolves `end`
     *    - Converts subscripts → linear indices
     *    - Performs bounds validation via `parseSubscript`
     *
     * 3. **Collection**
     *    ```ts
     *    collectLinearIndices(...)
     *    ```
     *    - Produces final linear index list
     *
     *
     * ### 15.3 Selection Pipeline
     *
     * Element access follows:
     *
     * ```text
     * indices → applyLinearSelection → shape reconstruction
     * ```
     *
     * - `applyLinearSelection(...)`
     *   - Retrieves elements using `getElementByLinearIndex`
     *
     * - Shape reconstruction:
     *   - Logical indexing → column vector (or mask-shaped vector)
     *   - Linear indexing:
     *     - `(:)` → column vector
     *     - otherwise → row vector
     *   - Subscript indexing:
     *     - Uses `computeIndexingStructure`
     *     - Uses `resolveIndexPlan`
     *     - Final adjustment via `collapseResult`
     *
     *
     * ### 15.4 Assignment Pipeline
     *
     * Assignment is centralized via:
     *
     * ```ts
     * applyLinearAssignment(...)
     * ```
     *
     * Features:
     * - Scalar expansion
     * - Strict size validation
     * - Field-aware assignment (structures supported)
     * - Deterministic overwrite (last index wins)
     *
     * High-level flow:
     *
     * ```text
     * resolve indices → expand target → assign values
     * ```
     *
     * Expansion rules:
     * - Linear growth allowed only for vectors
     * - Multidimensional growth uses `expand(...)`
     *
     *
     * ### 15.5 Deletion Semantics
     *
     * Deletion is handled in two layers:
     *
     * - High-level:
     *   ```ts
     *   deleteElements(...)
     *   ```
     *   - Enforces MATLAB rule:
     *     → exactly one non-colon dimension
     *
     * - Low-level:
     *   ```ts
     *   applyDeletionFromIndices(...)
     *   ```
     *   - Removes elements using linear filtering
     *   - Preserves vector orientation when applicable
     *
     *
     * ### 15.6 Logical Indexing Implementation
     *
     * Logical indexing is treated as a specialization of linear indexing:
     *
     * ```text
     * mask → logicalToLinearIndices → linear pipeline
     * ```
     *
     * Rules:
     * - Mask is always linearized
     * - `true` selects index
     * - `false` skips index
     * - Scalar logical:
     *   - `true` → first element
     *   - `false` → empty result
     *
     * Output shape:
     * - Always column vector unless mask is a vector (row preserved)
     *
     *
     * ### 15.7 Shape Resolution Strategy
     *
     * Shape is **not derived from indices directly**, but from a plan:
     *
     * ```ts
     * resolveIndexPlan(...)
     * ```
     *
     * This determines:
     * - Linear vs multidimensional behavior
     * - Full slice detection (`:`)
     * - Scalar vs vector indexing
     * - Active dimensions
     * - Whether collapse is required
     *
     * Final shape adjustments:
     * - `collapseResult(...)`
     *   - Handles dimension folding
     *   - Preserves MATLAB-compatible edge cases:
     *     - `A(:,j)`
     *     - `A(i,:)`
     *     - N-D flattening
     *
     *
     * ### 15.8 Design Principles
     *
     * The implementation follows strict architectural rules:
     *
     * - **Single responsibility**
     *   - Index resolution, selection, assignment, and shape are separated
     *
     * - **Linear-first execution model**
     *   - All operations operate on linear indices internally
     *
     * - **MATLAB compatibility as constraint**
     *   - Edge cases explicitly preserved
     *
     * - **Deterministic behavior**
     *   - No ambiguity in index interpretation
     *
     * - **Extensibility**
     *   - Logical, numeric, and future index types share the same pipeline
     *
     *
     * ### 15.9 Summary
     *
     * The MathJSLab engine implements MATLAB indexing through:
     *
     * ```text
     * Normalize → Resolve → Linearize → Apply → Reshape
     * ```
     *
     * This unified model ensures:
     * - Correctness
     * - Maintainability
     * - Full compatibility with MATLAB semantics
     *
     * while keeping the internal execution model simple and robust.
     *
     * ## Sources
     *
     * - [MathWorks - Matrix Indexing in MATLAB](https://www.mathworks.com/company/technical-articles/matrix-indexing-in-matlab.html)
     * - [MathWorks - Array Indexing](https://www.mathworks.com/help/matlab/math/array-indexing.html)
     * - [MathWorks - Detailed Rules About Array Indexing](https://www.mathworks.com/help/matlab/learn_matlab/array-indexing.html)
     * - [MathWorks - Indexed Assignment](https://www.mathworks.com/help/matlab/math/detailed-rules-about-array-indexing.html)
     * - [MathWorks - Learn MATLAB: Array Indexing](https://www.mathworks.com/help/matlab/math/indexed-assignment.html)
     * - [TutorialsPoint - MATLAB Array Indexing](https://www.tutorialspoint.com/matlab/matlab_array_indexing.htm)
     */

    private static colon(n: number): MultiArray {
        const arr = new MultiArray([1, n], Complex.zero());
        for (let i = 0; i < n; i++) {
            arr.array[MultiArrayStorage.rowColumnIndex(arr.dimension, 0, i)] = Complex.create(i + 1);
        }
        return arr;
    }

    /**
     * Normalize an indexing expression into a canonical structure used by
     * MultiArray get/set/delete operations.
     *
     * This function is the entry point for interpreting MATLAB-like indexing.
     * It converts the raw `indexList` (which may contain scalars, vectors,
     * or MultiArray objects) into a uniform representation that can be used
     * by iteration and linear index resolution.
     *
     * Behavior:
     * - Detects linear indexing when a single index argument is provided.
     * - Expands missing dimensions with implicit colon (:) to match the
     *   number of dimensions of the target array.
     * - Linearizes all index arguments into flat arrays.
     * - Computes the total number of indexed elements (cartesian product).
     *
     * Notes:
     * - This function does NOT validate bounds or apply indexing; it only
     *   prepares structural information.
     * - Logical indexing is NOT handled here and must be intercepted before
     *   calling this function.
     *
     * @param dimension Shape of the target MultiArray (e.g. [m, n, ...]).
     * @param indexList Raw index arguments as provided by the interpreter.
     *
     * @returns An object describing the normalized indexing plan:
     * - isLinear: true if indexing uses a single argument (linear indexing)
     * - originalIndexCount: number of indices provided by the user
     * - args: array of linearized index arrays (one per dimension)
     * - argsLength: length of each index array
     * - total: total number of indexed elements (product of argsLength)
     *
     * @throws RangeError if indexList is empty
     */
    private static readonly computeIndexingStructure = (dimension: number[], indexList: IndexArgument[]): NormalizedIndexingStructure => {
        if (indexList.length === 0) {
            throw new RangeError('invalid empty index list.');
        }
        const normalizeSubscriptIndex = (index: IndexArgument, dimensionIndex: number): IndexArgument => {
            if (!MultiArray.isLogicalIndex(index)) {
                return index;
            }
            const mask = MultiArray.logicalMaskFromIndexArgument(index);
            const values = MultiArray.linearizedLogicalMask(mask);
            const selected: ComplexType[] = [];
            for (let n = 0; n < values.length; n++) {
                if (n >= dimension[dimensionIndex]) {
                    throw new RangeError(`logical index out of bound ${dimension[dimensionIndex]}.`);
                }
                if (Complex.realToNumber(values[n])) {
                    selected.push(Complex.create(n + 1));
                }
            }
            return MultiArray.toColumnVector(selected);
        };
        const nd = dimension.length;
        const originalIndexCount = indexList.length;
        /* Linear case */
        if (indexList.length === 1) {
            const linearIndex = indexList[0];
            const arg = MultiArray.linearize(linearIndex);
            const totalLength = dimension.reduce((p, c) => p * c, 1);
            const isLinearColonOnly =
                MultiArray.isInstanceOf(linearIndex) &&
                MultiArray.isColumnVector(linearIndex) &&
                arg.length === totalLength &&
                arg.every((value, index) => Complex.isInstanceOf(value) && Complex.realToNumber(value) === index + 1);
            return {
                isLinear: true,
                isLinearColonOnly,
                linearIndexDimension: MultiArray.isInstanceOf(linearIndex) ? linearIndex.dimension.slice() : [1, 1],
                originalIndexCount,
                args: [arg],
                argsLength: [arg.length],
                total: arg.length,
            };
        }
        /* Fill dimensions with ":"" */
        const indexListFull = indexList.slice();
        while (indexListFull.length < nd) {
            indexListFull.push(MultiArray.colon(dimension[indexListFull.length]));
        }
        /* Linearize */
        const args = indexListFull.map((index, dimensionIndex) => MultiArray.linearize(normalizeSubscriptIndex(index, dimensionIndex)));
        const argsLength = args.map((arg) => arg.length);
        const total = argsLength.reduce((p, c) => p * c, 1);
        return {
            isLinear: false,
            isLinearColonOnly: false,
            originalIndexCount,
            args,
            argsLength,
            total,
        };
    };

    /**
     * Iterate over a normalized indexing structure and resolve each position
     * into a linear index of the target MultiArray.
     *
     * This function bridges the gap between:
     * - The cartesian product of index arguments (produced by computeIndexingStructure)
     * - The actual linear indices used to access elements in memory
     *
     * Behavior:
     * - Iterates over all combinations of indices (cartesian product)
     * - Converts each iteration step `n` into a multi-dimensional subscript
     *   relative to the index arguments (not the target array)
     * - Maps those subscripts into actual index values (subscriptArgs)
     * - Resolves each subscriptArgs into a linear index using MATLAB rules
     *   (including support for `end` via parseSubscript)
     * - Invokes the callback with:
     *   - subscriptArgs: the resolved indices per dimension (1-based)
     *   - linearIndex: the corresponding linear index in the target array (0-based)
     *   - n: the iteration counter (0-based)
     *
     * Notes:
     * - This function assumes `idx` was produced by computeIndexingStructure.
     * - Bounds checking and `end` resolution are delegated to parseSubscript.
     * - The iteration order follows column-major semantics (MATLAB-compatible).
     * - This function does NOT perform any read/write; it only drives iteration.
     *
     * @param idx Normalized indexing structure (args, argsLength, total).
     * @param dimension Shape of the target MultiArray.
     * @param callback Function invoked for each indexed element.
     * @param input Optional input string (used for error reporting).
     * @param interpreter Optional interpreter (used for resolving expressions like `end`).
     */
    private static readonly iterateWithLinearIndex = (
        idx: NormalizedIndexingStructure,
        dimension: number[],
        callback: (subscriptArgs: ComplexType[], linearIndex: number, n: number) => void,
        input?: string,
        interpreter?: RuntimeDisplay,
    ): void => {
        for (let n = 0; n < idx.total; n++) {
            const subscript = MultiArray.linearIndexToSubscript(idx.argsLength, n);
            const subscriptArgs: ComplexType[] = subscript.map((s, r) => idx.args[r][s - 1] as ComplexType);
            const linearIndex = MultiArray.parseSubscript(dimension, subscriptArgs, input, interpreter);
            callback(subscriptArgs, linearIndex, n);
        }
    };

    /**
     * Resolve the structural "indexing plan" for a given indexing operation.
     *
     * This function analyzes the normalized indexing structure and extracts
     * semantic information about how the result should be shaped and interpreted.
     *
     * It does NOT perform indexing itself. Instead, it provides metadata used by:
     * - getElements → to shape the output (row/column/folding)
     * - collapseResult → to decide dimensional reduction
     *
     * The plan captures both:
     * 1. Legacy compatibility flags (MATLAB-like behavior)
     * 2. Structural semantics per dimension (more expressive and future-proof)
     *
     * ------------------------------------------------------------
     * CONCEPTUAL MODEL
     * ------------------------------------------------------------
     *
     * Each dimension is classified as:
     * - full slice   → ":" (entire dimension selected)
     * - scalar index → single position (dimension collapses)
     * - partial      → subset of elements
     *
     * From this, we derive:
     * - activeDimensions → dimensions that are actually being restricted
     * - isFullSlice      → per-dimension ":" detection
     * - isScalarIndex    → per-dimension scalar selection
     *
     * ------------------------------------------------------------
     * SPECIAL CASE: LINEAR INDEXING
     * ------------------------------------------------------------
     *
     * When idx.isLinear === true:
     * - The operation ignores multi-dimensional structure
     * - The array is treated as a column-major linear vector
     * - activeDimensions is reduced to a single conceptual dimension
     *
     * ------------------------------------------------------------
     * COMPATIBILITY FLAGS (LEGACY BEHAVIOR)
     * ------------------------------------------------------------
     *
     * These flags preserve MATLAB-like shaping behavior:
     *
     * - isColonOnly:
     *   True when linear indexing selects the entire array (A(:))
     *
     * - isRowSelection:
     *   Detects A(1,:) pattern → result should be a row vector
     *
     * - isColumnSelection:
     *   Detects A(:,1) pattern → result should be a column vector
     *
     * - requiresCollapse:
     *   True when fewer indices than dimensions were provided.
     *   This triggers dimensional folding (e.g., A(2,:) on 3D arrays)
     *
     * ------------------------------------------------------------
     * NOTES
     * ------------------------------------------------------------
     *
     * - Dimension padding with ":" is applied implicitly before classification.
     * - This function is purely analytical (no data access or mutation).
     * - The returned plan is consumed downstream by shape resolution logic.
     *
     * @param dimension Shape of the target MultiArray.
     * @param idx Normalized indexing structure from computeIndexingStructure.
     *
     * @returns Indexing plan describing structural semantics of the operation.
     */
    private static readonly resolveIndexPlan = (dimension: number[], idx: NormalizedIndexingStructure): IndexingPlan => {
        const nd = dimension.length;
        /* Linear case */
        if (idx.isLinear) {
            return {
                isLinear: true,
                isColonOnly: idx.isLinearColonOnly,
                isRowSelection: false,
                isColumnSelection: false,
                requiresCollapse: false,
                activeDimensions: [0],
                isFullSlice: [idx.isLinearColonOnly],
                isScalarIndex: [idx.argsLength[0] === 1],
            };
        }
        /* Normalize dimensions (implicit padding with :) */
        const fullArgsLength = idx.argsLength.slice();
        while (fullArgsLength.length < nd) {
            fullArgsLength.push(dimension[fullArgsLength.length]);
        }
        /* Classification by dimension. */
        const isFullSlice: boolean[] = [];
        const isScalarIndex: boolean[] = [];
        const activeDimensions: number[] = [];
        for (let d = 0; d < nd; d++) {
            const len = fullArgsLength[d];
            const dim = dimension[d];
            const full = len === dim;
            const scalar = len === 1;
            isFullSlice.push(full);
            isScalarIndex.push(scalar);
            /* active dimension = not complete ":" */
            if (!full) {
                activeDimensions.push(d);
            }
        }
        /* Flags */
        const isRowSelection = idx.originalIndexCount === 2 && idx.argsLength[0] === 1;
        const isColumnSelection = idx.originalIndexCount === 2 && idx.argsLength[1] === 1;
        const requiresCollapse = idx.originalIndexCount < nd;
        /* Result */
        return {
            isLinear: false,
            isColonOnly: false,
            isRowSelection,
            isColumnSelection,
            requiresCollapse,
            activeDimensions,
            isFullSlice,
            isScalarIndex,
        };
    };

    /**
     * Retrieve an element from a MultiArray using a 0-based linear index.
     *
     * This method provides a unified access path for both plain values and
     * structured field access. It retrieves the canonical linear slot directly,
     * using column-major order (MATLAB semantics).
     *
     * If a non-empty `field` path is provided, the access is delegated to
     * Structure.getField, allowing nested field resolution (e.g., A(i).field.subfield).
     *
     * @param M Source MultiArray.
     * @param linearIndex Zero-based linear index (column-major order).
     * @param field Structure field access path. If empty, returns the raw element.
     * @returns The selected element or nested field value.
     *
     * @throws RangeError If the linear index is out of bounds (indirectly via index conversion).
     *
     * @remarks
     * - Assumes that `linearIndex` has already been validated.
     * - This function is intentionally minimal and side-effect free.
     * - Used as the core primitive by higher-level selection helpers such as
     *   `applyLinearSelection` and indexing pipelines.
     */
    private static readonly getElementByLinearIndex = (M: MultiArray, linearIndex: number, field: string[]): ElementType => {
        const element = MultiArrayStorage.getLinear(M, linearIndex);
        return field.length > 0 ? MultiArray.getStructureField(element, field) : element;
    };

    /**
     * Set element in a MultiArray using a linear index (column-major order).
     *
     * This function is the write counterpart of `getElementByLinearIndex` and
     * centralizes all element assignment at the lowest level of the indexing pipeline.
     *
     * The linear index is assumed to be **0-based** and addresses the canonical
     * storage directly according to MATLAB/Octave column-major semantics.
     *
     * If a field path is provided, the assignment is performed on a nested
     * structure field instead of directly replacing the element.
     *
     * @param M Target MultiArray.
     * @param linearIndex Zero-based linear index in column-major order.
     * @param value Value to assign at the specified position.
     * @param field Optional structure field access path.
     *
     * @throws RangeError If the linear index is out of bounds (indirectly via index conversion).
     * @throws Error If field access is invalid for the target element.
     */
    private static readonly setElementByLinearIndex = (M: MultiArray, linearIndex: number, value: ElementType, field: string[]): void => {
        if (field.length > 0) {
            MultiArray.structureAssignFieldPath(MultiArrayStorage.getLinear(M, linearIndex), field, value);
        } else {
            MultiArrayStorage.setLinear(M, linearIndex, value);
        }
    };

    /**
     * Collapse an intermediate indexing result to its final shape according to MATLAB rules.
     *
     * After element selection, the intermediate result (`resultFull`) is typically constructed
     * as a full N-dimensional array. This function applies MATLAB's post-processing rules
     * to determine the final output shape, including dimension collapsing and vector orientation.
     *
     * Behavior:
     *
     * 1) No collapse required:
     *    - If the number of index arguments matches the array dimensionality,
     *      the result is returned as-is.
     *
     * 2) Special 2D cases (highest priority, MATLAB-compatible):
     *    - Column selection: A(:, j)
     *        → returns a column vector (n×1)
     *
     *    - Row selection: A(i, :)
     *        → returns a row vector (1×n)
     *        → also applies to higher dimensions with implicit folding
     *
     * 3) General MATLAB folding rule:
     *    - When indexing reduces dimensionality (partial indexing),
     *      higher dimensions are folded into columns.
     *    - Result becomes a 2D matrix:
     *        rows = size along first dimension
     *        cols = total elements / rows
     *
     *    - Elements are filled in column-major order (MATLAB layout).
     *
     * 4) Default:
     *    - If none of the above applies, the intermediate result is returned unchanged.
     *
     * Notes:
     * - This function enforces MATLAB-compatible shape semantics after indexing.
     * - It does not modify element values, only their arrangement.
     * - The `plan` parameter encodes structural properties of the indexing operation,
     *   but only a subset is currently used for collapse decisions.
     *
     * @param resultFull Intermediate full result (before collapse).
     * @param originalDimension Original dimensions of the source array.
     * @param idx Indexing structure (argument counts and shapes).
     * @param plan Precomputed indexing plan describing selection semantics.
     *
     * @returns Final MultiArray with correct MATLAB-compatible shape.
     */
    private static readonly collapseResult = (resultFull: MultiArray, originalDimension: number[], idx: NormalizedIndexingStructure, plan: IndexingPlan): MultiArray => {
        /* No collapse */
        if (!plan.requiresCollapse) {
            return resultFull;
        }
        const linear = MultiArray.linearize(resultFull);
        /* Classic cases */
        /* A(:,3) → column vector */
        if (idx.originalIndexCount === 2 && idx.argsLength[1] === 1) {
            const rows = idx.argsLength[0];
            const result = new MultiArray([rows, 1]);
            for (let i = 0; i < rows; i++) {
                result.array[MultiArrayStorage.rowColumnIndex(result.dimension, i, 0)] = resultFull.array[MultiArrayStorage.rowColumnIndex(resultFull.dimension, i, 0)];
            }
            MultiArray.setType(result);
            return result;
        }
        /* A(2,:) → row vector (includes 3D folding) */
        if (idx.originalIndexCount === 2 && idx.argsLength[0] === 1) {
            const result = MultiArray.toRowVector(linear);
            MultiArray.setType(result);
            return result;
        }
        /* General MATLAB case → Folding to 2D */
        if (resultFull.dimension.length > 2) {
            const rows = resultFull.dimension[0];
            const cols = linear.length / rows;
            const result = new MultiArray([rows, cols]);
            let k = 0;
            for (let j = 0; j < cols; j++) {
                for (let i = 0; i < rows; i++) {
                    result.array[MultiArrayStorage.rowColumnIndex(result.dimension, i, j)] = linear[k++];
                }
            }
            MultiArray.setType(result);
            return result;
        }
        return resultFull;
    };

    /**
     * Shape the result of linear indexing according to MATLAB/Octave rules.
     *
     * `A(:)` is always a column vector. For explicit `A(P)`, vector sources keep
     * their own row/column orientation when `P` is also a vector; matrix-shaped
     * sources or matrix-shaped `P` use the shape of `P`.
     */
    private static readonly linearIndexResult = (source: MultiArray, selected: ElementType[], idx: NormalizedIndexingStructure, plan: IndexingPlan): MultiArray => {
        if (plan.isColonOnly) {
            return MultiArray.preserveEmptyStructureSchema(source, MultiArray.toColumnVector(selected));
        }
        const indexDimension = idx.linearIndexDimension ?? [1, selected.length];
        if (MultiArray.arrayIsVector(source) && indexDimension.length === 2 && (indexDimension[0] === 1 || indexDimension[1] === 1)) {
            return MultiArray.preserveEmptyStructureSchema(source, MultiArray.isRowVector(source) ? MultiArray.toRowVector(selected) : MultiArray.toColumnVector(selected));
        }
        const result = new MultiArray(indexDimension);
        for (let n = 0; n < selected.length; n++) {
            MultiArrayStorage.setLinear(result, n, selected[n]);
        }
        return MultiArray.preserveEmptyStructureSchema(source, result);
    };

    /**
     * Shape the result of logical indexing as the equivalent linear indexing by
     * `find(mask)`.
     *
     * For vector sources and vector masks, MATLAB/Octave preserve the source
     * orientation. For matrix-shaped sources with vector masks, the result follows
     * the mask orientation. Matrix-shaped logical masks produce a column vector.
     */
    private static readonly logicalIndexResult = (source: MultiArray, selected: ElementType[], mask: MultiArray): MultiArray => {
        if (MultiArray.arrayIsVector(source) && MultiArray.arrayIsVector(mask)) {
            return MultiArray.preserveEmptyStructureSchema(source, MultiArray.isRowVector(source) ? MultiArray.toRowVector(selected) : MultiArray.toColumnVector(selected));
        }
        if (MultiArray.arrayIsVector(mask)) {
            return MultiArray.preserveEmptyStructureSchema(source, MultiArray.isRowVector(mask) ? MultiArray.toRowVector(selected) : MultiArray.toColumnVector(selected));
        }
        return MultiArray.preserveEmptyStructureSchema(source, MultiArray.toColumnVector(selected));
    };

    /**
     * Normalize a scalar or array logical subscript to a `MultiArray` mask.
     * @param arg Logical index argument.
     * @returns Logical mask as a `MultiArray`.
     */
    private static readonly logicalMaskFromIndexArgument = (arg: IndexArgument): MultiArray => (Complex.isInstanceOf(arg) ? MultiArray.scalarToMultiArray(arg) : arg);

    /**
     * Linearize and validate a logical mask as numeric/logical complex values.
     * @param items Logical mask.
     * @param id Optional identifier for diagnostics.
     * @returns Linearized logical mask values.
     */
    private static readonly linearizedLogicalMask = (items: MultiArray, id?: string): ComplexType[] => {
        const mask = MultiArray.linearize(items);
        if (!mask.every(Complex.isInstanceOf)) {
            throw new EvalError(`${id ?? ''}: invalid logical index.`);
        }
        return mask;
    };

    /**
     * Convert a logical mask into a list of linear indices (0-based).
     *
     * MATLAB semantics:
     * - Logical indexing is interpreted in linear (column-major) order.
     * - The mask is first linearized, then applied element-wise to the
     *   linearized target array.
     * - Each `true` value selects the corresponding linear position.
     * - `false` values are ignored.
     *
     * Validation rules:
     * - The mask length must not exceed the number of elements in `M`.
     * - If the mask is shorter than `M`, it is applied only to the
     *   corresponding leading elements (MATLAB-compatible behavior).
     *
     * Notes:
     * - Returned indices are 0-based (internal engine convention).
     * - The returned list may be empty (e.g., when mask is all false).
     * - This function does NOT handle scalar logicals; those must be
     *   normalized beforehand by the caller (e.g., via `scalarToMultiArray`).
     *
     * @param M Target MultiArray being indexed.
     * @param items Logical mask as a MultiArray.
     * @param id Optional identifier (used for error messages).
     * @returns Array of selected linear indices (0-based).
     *
     * @throws EvalError If the mask length exceeds the number of elements in `M`.
     */
    private static readonly logicalToLinearIndices = (M: MultiArray, items: MultiArray, id?: string): number[] => {
        const linearM = MultiArray.linearize(M);
        const mask = MultiArray.linearizedLogicalMask(items, id);
        if (mask.length > linearM.length) {
            throw new EvalError(`${id ?? ''}(${mask.length}): out of bound ${linearM.length} (dimensions are ${M.dimension.join('x')})`);
        }
        const result: number[] = [];
        for (let i = 0; i < mask.length; i++) {
            if (Complex.realToNumber(mask[i])) {
                result.push(i); // 0-based linear index.
            }
        }
        return result;
    };

    /**
     * Normalize logical indexing input into a list of linear indices (0-based).
     *
     * This is a thin wrapper around {@link logicalToLinearIndices}, introduced to:
     * - Provide a stable abstraction point for logical index resolution
     * - Allow future extensions (e.g., scalar logical handling, special cases)
     * - Keep dispatcher and high-level indexing code decoupled from low-level logic
     *
     * The logical mask is interpreted in linear (column-major) order, following
     * MATLAB semantics:
     * - True values select corresponding linear positions
     * - False values are ignored
     * - Mask length must not exceed the number of elements in `M`
     *
     * @param M Target MultiArray being indexed.
     * @param items Logical mask as a MultiArray.
     * @param id Identifier (used for error reporting).
     * @returns Array of selected linear indices (0-based).
     */
    private static logicalMaskToIndexList = (M: MultiArray, items: MultiArray, id: string): number[] => {
        return MultiArray.logicalToLinearIndices(M, items, id);
    };

    /**
     * Determine whether an argument represents logical indexing.
     *
     * This function identifies both supported forms of logical indices:
     *
     * 1) Logical MultiArray
     *    - e.g., A([true false true])
     *
     * 2) Logical scalar (Complex)
     *    - e.g., A(true), A(false)
     *
     * This distinction is important because scalar logicals behave differently
     * from numeric scalars:
     * - A(true)  → selects the first element (linear index 1 in MATLAB)
     * - A(false) → selects no elements (returns empty array)
     *
     * Notes:
     * - This function is used by indexing dispatchers to route execution
     *   into the logical indexing pipeline.
     * - It does not validate shape or size compatibility; it only detects type.
     * - Scalar logicals must be normalized (e.g., via scalarToMultiArray)
     *   before further processing.
     *
     * @param arg Index argument (scalar or MultiArray).
     * @returns True if the argument should be treated as logical indexing.
     */
    private static isLogicalIndex(arg: IndexArgument): boolean {
        return (MultiArray.isInstanceOf(arg) && arg.type === Complex.LOGICAL) || (Complex.isInstanceOf(arg) && arg.type === Complex.LOGICAL);
    }

    /**
     * Apply linear selection on a MultiArray and return the extracted elements.
     *
     * This function performs the core data extraction step of the indexing pipeline:
     * given a list of linear indices (0-based), it retrieves the corresponding
     * elements from the source array in order.
     *
     * Selection follows MATLAB semantics:
     * - Indices refer to positions in column-major (linearized) order
     * - The output preserves the order of `indices`
     * - No reshaping is performed here (result is always a flat array)
     *
     * If a field path is provided, each selected element is resolved through
     * structure field access instead of returning the raw element.
     *
     * @param M Source MultiArray.
     * @param indices Linear indices (0-based, column-major order).
     * @param field Optional structure field access path.
     * @returns Flat array of selected elements, in the same order as `indices`.
     *
     * @remarks
     * - This function is side-effect free.
     * - It assumes indices have already been validated.
     * - Shape/orientation (row/column/matrix) is handled later in the pipeline
     *   (e.g., in getElements and collapseResult).
     * - Acts as the core primitive for both numeric and logical indexing.
     */
    private static applyLinearSelection = (M: MultiArray, indices: number[], field: string[]): ElementType[] => {
        const result: ElementType[] = [];
        for (const lin of indices) {
            result.push(MultiArray.getElementByLinearIndex(M, lin, field));
        }
        return result;
    };

    /**
     * Apply linear assignment on a MultiArray using a list of linear indices.
     *
     * This function performs the core write operation of the indexing pipeline.
     * Given a set of linear indices (0-based), it assigns values to the corresponding
     * positions in the target array, following MATLAB assignment semantics.
     *
     * Behavior:
     *
     * 1) Scalar expansion (broadcast):
     *    - If `values` contains a single element, it is assigned to all indices.
     *
     * 2) Element-wise assignment:
     *    - If `values.length > 1`, its length must match `indices.length`.
     *    - Each value is assigned to the corresponding index in order.
     *
     * 3) Structure field assignment:
     *    - If a non-empty `field` path is provided, assignment is delegated to
     *      nested structure fields instead of replacing the element itself.
     *
     * Validation:
     * - Throws if the number of values does not match the number of indices
     *   (unless scalar expansion applies).
     *
     * @param M Target MultiArray.
     * @param indices Linear indices (0-based, column-major order).
     * @param values Linearized right-hand side values.
     * @param field Optional structure field access path.
     *
     * @throws EvalError If dimensions are nonconformant.
     *
     * @remarks
     * - This function does not handle deletion (A(I) = []); that is handled upstream.
     * - Assumes indices are already validated and within bounds.
     * - Does not perform resizing or expansion of `M`; that is also handled upstream.
     * - Acts as the unified assignment primitive for both numeric and logical indexing.
     */
    private static applyLinearAssignment = (M: MultiArray, indices: number[], values: ElementType[], field: string[]): void => {
        const isScalar = values.length === 1;
        if (!isScalar && values.length !== indices.length) {
            throw new EvalError(`=: nonconformant arguments (op1 is ${indices.length}x1, op2 is ${values.length}x1)`);
        }
        for (let n = 0; n < indices.length; n++) {
            const value = isScalar ? values[0] : values[n];
            MultiArray.setElementByLinearIndex(M, indices[n], value, field);
        }
    };

    /**
     * Resolve an index list (logical or numeric) into linear indices (0-based).
     *
     * This function is the core of the indexing engine. It normalizes all supported
     * indexing modes into a unified representation: a list of linear indices in
     * column-major order.
     *
     * It does NOT perform element access or assignment — only index resolution.
     *
     * Supported indexing modes:
     *
     * 1) Logical indexing:
     *    - Triggered when a single logical argument is provided.
     *    - Accepts both logical MultiArray and logical scalar.
     *    - Scalar logicals are normalized:
     *        true  → selects first element
     *        false → selects no elements
     *    - The mask is applied in linear (column-major) order.
     *
     * 2) Numeric indexing:
     *    - Supports linear indexing (single argument)
     *    - Supports multi-dimensional indexing (A(i,j,...))
     *    - Supports colon (:) and range expressions
     *    - Supports `end` keyword via interpreter
     *
     * Processing steps (numeric case):
     *    a) Normalize index structure via `computeIndexingStructure`
     *    b) Iterate over all index combinations
     *    c) Convert each subscript tuple into a linear index using `parseSubscript`
     *
     * Output:
     * - A flat array of 0-based linear indices
     * - Order matches MATLAB evaluation order (column-major traversal)
     *
     * @param M Target MultiArray being indexed.
     * @param id Identifier (used for error reporting and `end` resolution).
     * @param indexList Raw index arguments (scalars, arrays, or logical masks).
     * @param interpreter Optional interpreter used to resolve dynamic expressions (e.g., `end`).
     *
     * @returns Array of linear indices (0-based).
     *
     * @throws EvalError or RangeError for invalid indices or out-of-bounds access.
     *
     * @remarks
     * - This function unifies logical and numeric indexing into a single pipeline.
     * - It is side-effect free.
     * - It guarantees that downstream operations (selection or assignment)
     *   operate only on validated linear indices.
     *
     * - The returned indices may:
     *     * be empty (e.g., a(false))
     *     * contain duplicates (allowed in MATLAB)
     *     * be unordered (depending on index expressions)
     *
     * - Shape/orientation semantics are handled separately (e.g., in getElements
     *   and collapseResult).
     */
    public static resolveLinearIndices = (M: MultiArray, id: string, indexList: IndexArgument[], interpreter?: RuntimeDisplay): number[] => {
        /* Logical indexing */
        if (indexList.length === 1 && MultiArray.isLogicalIndex(indexList[0])) {
            const mask = MultiArray.logicalMaskFromIndexArgument(indexList[0]);
            return MultiArray.logicalToLinearIndices(M, mask, id);
        }
        /* Numerical indexing */
        const idx = MultiArray.computeIndexingStructure(M.dimension, indexList);
        const indices: number[] = [];
        MultiArray.iterateWithLinearIndex(
            idx,
            M.dimension,
            (_, linearIndex) => {
                indices.push(linearIndex);
            },
            id,
            interpreter,
        );
        return indices;
    };

    /**
     * Collect linear indices from a normalized indexing structure.
     *
     * This is a convenience wrapper around {@link iterateWithLinearIndex} that
     * gathers all computed linear indices into a flat array.
     *
     * It is used in numeric indexing to convert a precomputed indexing structure
     * (`idx`) into a list of linear indices (0-based), ready for selection or
     * assignment.
     *
     * Behavior:
     * - Iterates over all index combinations defined in `idx`
     * - Converts each subscript tuple into a linear index
     * - Preserves iteration order (column-major traversal)
     *
     * @param idx Normalized indexing structure (from computeIndexingStructure).
     * @param dimension Target array dimensions.
     * @param input Optional input string (used for error reporting).
     * @param interpreter Optional interpreter (used to resolve dynamic expressions such as `end`).
     *
     * @returns Array of linear indices (0-based).
     *
     * @remarks
     * - This function is side-effect free.
     * - It does not perform validation; assumes `idx` is already normalized.
     * - Equivalent to manually accumulating results from iterateWithLinearIndex.
     * - Used to simplify and centralize index collection logic.
     */
    private static collectLinearIndices = (idx: NormalizedIndexingStructure, dimension: number[], input?: string, interpreter?: RuntimeDisplay): number[] => {
        const indices: number[] = [];
        MultiArray.iterateWithLinearIndex(
            idx,
            dimension,
            (_, linearIndex) => {
                indices.push(linearIndex);
            },
            input,
            interpreter,
        );
        return indices;
    };

    /**
     * Apply deletion on a MultiArray using a list of linear indices.
     *
     * This function performs linear deletion (A(I) = []) by removing the elements
     * at the specified linear indices and compacting the remaining data.
     *
     * Behavior:
     * - The array is first linearized (column-major order)
     * - Elements at positions in `indices` are removed
     * - The remaining elements are compacted into a new linear sequence
     *
     * Shape reconstruction:
     * - If the original array is a vector:
     *     - Row vector: result remains a row vector
     *     - Column vector: result remains a column vector
     *
     * - If the original array is not a vector:
     *     - The result is converted to a column vector
     *     - This matches MATLAB behavior for ambiguous linear deletions
     *
     * Notes:
     * - Indices are assumed to be 0-based and already validated
     * - Duplicate indices are ignored (set semantics)
     * - Order of remaining elements is preserved
     *
     * @param M Target MultiArray (modified in-place).
     * @param indices Linear indices to remove (0-based).
     *
     * @remarks
     * - This function implements the core of logical and linear deletion.
     * - It does not validate index correctness or dimensional constraints;
     *   such checks must be performed upstream.
     * - Multi-dimensional structural deletions (e.g., A(:,2) = []) are handled
     *   elsewhere (e.g., in deleteElements).
     */
    private static applyDeletionFromIndices = (M: MultiArray, indices: number[]): void => {
        const linear = MultiArray.linearize(M);
        const removeSet = new Set(indices);
        const resultLinear = linear.filter((_, i) => !removeSet.has(i));
        let result: MultiArray;
        if (MultiArray.arrayIsVector(M)) {
            result = MultiArray.isRowVector(M) ? MultiArray.toRowVector(resultLinear) : MultiArray.toColumnVector(resultLinear);
        } else {
            /* Safe fallback (MATLAB tends to collapse to column in ambiguous linear deletions) */
            result = MultiArray.toColumnVector(resultLinear);
        }
        M.array = result.array;
        M.dimension = result.dimension;
    };

    /**
     * Retrieve elements from a MultiArray using MATLAB-like indexing semantics.
     *
     * This is the main entry point for element access (RHS indexing). It supports
     * both logical and numeric indexing, including multi-dimensional access,
     * linear indexing, colon expressions, and `end`.
     *
     * The indexing pipeline is divided into three stages:
     *
     * 1) Index resolution:
     *    - All index expressions are normalized into linear indices (0-based)
     *    - Performed by {@link resolveLinearIndices}
     *
     * 2) Element selection:
     *    - Elements are extracted in column-major order
     *    - Performed by {@link applyLinearSelection}
     *
     * 3) Shape reconstruction:
     *    - Result is reshaped according to MATLAB rules
     *    - Includes special handling for logical indexing and partial indexing
     *
     * Supported indexing modes:
     *
     * - Logical indexing:
     *     A(mask)
     *     • mask may be a logical array or scalar
     *     • scalar true  → selects first element
     *     • scalar false → returns empty array
     *     • result shape follows mask orientation:
     *         - vector mask → preserves row/column orientation
     *         - matrix mask → result is a column vector
     *
     * - Linear indexing:
     *     A(I)
     *     • returns row vector unless I is ":" (full selection)
     *     • A(:) → column vector
     *
     * - Multi-dimensional indexing:
     *     A(i,j,...)
     *     • supports colon (:), ranges, and `end`
     *     • result shape determined by MATLAB collapsing rules
     *
     * @param M Source MultiArray.
     * @param id Identifier (used for error reporting and `end` resolution).
     * @param field Optional structure field access path.
     * @param indexList Index arguments (numeric or logical).
     * @param interpreter Optional interpreter (used for dynamic expressions such as `end`).
     *
     * @returns Resulting element(s), as a MultiArray or scalar.
     *
     * @throws EvalError or RangeError for invalid indexing operations.
     *
     * @remarks
     * - This function is side-effect free.
     * - Logical indexing is handled as a special case due to its distinct
     *   shape semantics.
     * - Numeric indexing follows a unified pipeline using index structures
     *   and index plans.
     *
     * - Internally, all indexing is reduced to linear index operations,
     *   ensuring a consistent and extensible implementation.
     */
    public static readonly getElements = (M: MultiArray, id: string, field: string[], indexList: IndexArgument[], interpreter?: RuntimeDisplay): ElementType => {
        if (indexList.length === 0) {
            return M;
        }
        /* Solve indexes (unified) */
        const indices = MultiArray.resolveLinearIndices(M, id, indexList, interpreter);
        const selected = MultiArray.applyLinearSelection(M, indices, field);
        /* Logical case → special shape */
        if (indexList.length === 1 && MultiArray.isLogicalIndex(indexList[0])) {
            const mask = MultiArray.logicalMaskFromIndexArgument(indexList[0]);
            const result = MultiArray.logicalIndexResult(M, selected, mask);
            MultiArray.setType(result);
            return result;
        }
        /* Numerical case → original shape pipeline */
        const idx = MultiArray.computeIndexingStructure(M.dimension, indexList);
        const plan = MultiArray.resolveIndexPlan(M.dimension, idx);
        /* Linear */
        if (idx.isLinear) {
            const result = MultiArray.linearIndexResult(M, selected, idx, plan);
            MultiArray.setType(result);
            return result;
        }
        /* N-D */
        const resultFull = new MultiArray(idx.argsLength);
        for (let n = 0; n < selected.length; n++) {
            const [p, q] = MultiArray.subscriptToMultiArrayRowColumn(resultFull.dimension, MultiArray.linearIndexToSubscript(resultFull.dimension, n));
            resultFull.array[MultiArrayStorage.rowColumnIndex(resultFull.dimension, p, q)] = selected[n];
        }
        MultiArray.setType(resultFull);
        return MultiArray.collapseResult(resultFull, M.dimension, idx, plan);
    };

    /**
     * Assign values to elements of a MultiArray using numerical (non-logical) indexing.
     *
     * This method implements MATLAB-compatible assignment semantics, including:
     *
     * • Linear indexing:
     *   A(I) = V
     *
     * • Subscript indexing:
     *   A(i, j, k, ...) = V
     *
     * • Scalar expansion (broadcasting):
     *   A(I) = scalar → scalar is replicated to match target size
     *
     * • Shape conformity:
     *   numel(V) must be either 1 or equal to the number of indexed elements
     *
     * • Automatic array expansion:
     *   - Vectors grow when indexed beyond current bounds
     *   - N-D arrays expand per-dimension when valid
     *
     * • Deletion via empty assignment:
     *   A(I) = []
     *   - Only allowed when exactly one index is non-colon
     *   - Delegated to deleteElements()
     *
     * Internal pipeline:
     *
     * 1. Linearize RHS → `linearizedRight`
     * 2. Handle deletion case early
     * 3. Normalize indexing via computeIndexingStructure()
     * 4. Validate RHS conformity
     * 5. Resolve or create target array (including expansion)
     * 6. Collect linear indices via collectLinearIndices()
     *    → fully supports `end` and N-D indexing
     * 7. Apply assignment via applyLinearAssignment()
     *
     * Notes:
     *
     * • Index validation and bounds checking are delegated to:
     *   - testIndex()
     *   - parseSubscript()
     *
     * • This function does NOT handle logical indexing.
     *   Logical indexing is resolved upstream via resolveLinearIndices().
     *
     * • Deletion logic is intentionally separated to preserve MATLAB constraints.
     *
     *
     * @param scope Execution scope (symbol table)
     * @param id Target variable name
     * @param field Structure field access path (empty if none)
     * @param indexList Raw index expressions (already evaluated)
     * @param right Right-hand side MultiArray
     * @param input Optional original expression (for error reporting / `end`)
     * @param interpreter Interpreter instance (used for `end` resolution)
     *
     * @throws RangeError If indexing is invalid or nonconformant
     * @throws EvalError If assignment dimensions are incompatible
     */
    private static readonly setElementsNumerical = (
        scope: IndexAssignmentScope,
        id: string,
        field: string[],
        indexList: IndexArgument[],
        right: MultiArray,
        input?: string,
        interpreter?: RuntimeDisplay,
    ): void => {
        const linearizedRight = MultiArray.linearize(right);
        const assignmentValues = field.length > 0 && linearizedRight.length === 0 ? [right] : linearizedRight;
        /* Deletion (A(I) = []) */
        if (assignmentValues.length === 0) {
            const entry = scope.resolveName(id);
            if (!entry || !(entry.node instanceof MultiArray)) {
                throw new RangeError(`A(I) = []: index out of bounds: value ${MultiArray.firstElement(indexList[0])} out of bound 0`);
            }
            MultiArray.deleteElements(entry.node, indexList, input, interpreter);
            return;
        }
        /* Basic validation */
        if (indexList.length === 0) {
            throw new RangeError('invalid empty index list.');
        }
        const entryOriginal = scope.resolveName(id);
        const originalNode = entryOriginal?.node;
        const idx = MultiArray.computeIndexingStructure(originalNode instanceof MultiArray ? originalNode.dimension : [1], indexList);
        /* RHS compliance */
        const isScalar = assignmentValues.length === 1;
        if (!isScalar && assignmentValues.length !== idx.total) {
            throw new RangeError(`=: nonconformant arguments (op1 is ${idx.argsLength.join('x')}, op2 is ${right.dimension.join('x')})`);
        }
        /* Resolve target array (expansion) */
        let entry = entryOriginal;
        const argsMax = idx.args.map((arg) => Math.max(...arg.map((v) => MultiArray.testIndex(v as ComplexType))));
        if (entry) {
            if (entry.node instanceof MultiArray) {
                if (idx.isLinear) {
                    if (argsMax[0] > MultiArray.linearLength(entry.node)) {
                        if (MultiArray.isEmpty(entry.node)) {
                            const expansionFill =
                                field.length > 0
                                    ? MultiArray.createEmptyStructureWithFields([...new Set([...(entry.node.emptyStructureFields ?? []), field[0]])])
                                    : entry.node.isCell
                                      ? undefined
                                      : MultiArray.blankValueForExpansion(assignmentValues[0]);
                            MultiArray.expand(entry.node, [1, argsMax[0]], expansionFill);
                        } else if (MultiArray.arrayIsVector(entry.node)) {
                            if (entry.node.dimension[0] === 1) {
                                MultiArray.expand(entry.node, [1, argsMax[0]]);
                            } else {
                                MultiArray.expand(entry.node, [argsMax[0], 1]);
                            }
                        } else {
                            throw new RangeError('Invalid resizing operation or ambiguous assignment to an out-of-bounds array element.');
                        }
                    }
                } else {
                    MultiArray.expand(entry.node, argsMax);
                }
            } else {
                const value = entry.node as ElementType;
                const blankValue: ElementType = MultiArray.blankValueForExpansion(value);
                if (idx.isLinear) {
                    entry = scope.defineName(id, new MultiArray([1, argsMax[0]], blankValue));
                } else {
                    entry = scope.defineName(id, new MultiArray(argsMax, blankValue));
                }
                if (!(entry.node instanceof MultiArray)) {
                    throw new TypeError('internal error: index assignment target is not an array.');
                }
                entry.node.array[MultiArrayStorage.rowColumnIndex(entry.node.dimension, 0, 0)] = value;
            }
        } else {
            const createCellArray = field.length === 0 && right.isCell;
            const blankValue: ElementType =
                field.length > 0 ? MultiArray.createStructureValue(field) : createCellArray ? MultiArray.emptyArray() : MultiArray.blankValueForExpansion(assignmentValues[0]);
            if (idx.isLinear) {
                entry = scope.defineName(id, new MultiArray([1, argsMax[0]], blankValue, createCellArray));
            } else {
                entry = scope.defineName(id, new MultiArray(argsMax, blankValue, createCellArray));
            }
        }
        if (!(entry.node instanceof MultiArray)) {
            throw new TypeError('internal error: index assignment target is not an array.');
        }
        const M: MultiArray = entry.node;
        if (field.length > 0) {
            MultiArray.setEmptyStructureField(M, field[0]);
        }
        const dimension = M.dimension.slice();
        /* Collect linear indices (with `end` support) */
        const indices = MultiArray.collectLinearIndices(idx, dimension, input, interpreter);
        /* Centralized assignment */
        MultiArray.applyLinearAssignment(M, indices, assignmentValues, field);
    };

    /**
     * Unified assignment entry point for MultiArray.
     *
     * Dispatches between logical indexing and numerical indexing semantics,
     * implementing MATLAB-compatible behavior.
     *
     * Supported assignment modes:
     * - Logical indexing:     A(mask) = value
     * - Linear indexing:      A(I) = value
     * - Subscript indexing:   A(i,j,k,...) = value
     *
     * Logical indexing behavior:
     * - The mask is interpreted in linear (column-major) order
     * - Scalar logicals are promoted to a 1-element mask:
     *     - true  → selects first element
     *     - false → selects no elements
     * - Deletion is supported: A(mask) = []
     * - Shape of the mask does not need to match M exactly (linear semantics)
     *
     * Numerical indexing behavior:
     * - Delegated to setElementsNumerical
     * - Supports:
     *     - multi-dimensional indexing
     *     - `end` keyword (via interpreter)
     *     - scalar expansion (broadcasting)
     *     - automatic array expansion
     *     - deletion via []
     *
     * Deletion semantics:
     * - Logical deletion: handled here via linear filtering
     * - Numerical deletion: delegated to deleteElements (MATLAB constraints apply)
     *
     * Structure field assignment:
     * - If `field` is provided, assignment targets nested structure fields
     *
     * Error handling:
     * - Invalid variable or non-MultiArray target → EvalError
     * - Conformance and bounds errors are delegated to lower-level helpers
     *
     * @param scope     Execution scope (variable resolution)
     * @param id        Target variable name
     * @param field     Structure field access path (empty for direct assignment)
     * @param indexList Raw index expressions (logical or numeric)
     * @param right     Right-hand side value (MultiArray)
     * @param input     Optional source string (used for error reporting / `end`)
     * @param interpreter Optional interpreter for dynamic expressions (e.g., `end`)
     */
    public static readonly setElements = (
        scope: IndexAssignmentScope,
        id: string,
        field: string[],
        indexList: IndexArgument[],
        right: MultiArray,
        input?: string,
        interpreter?: RuntimeDisplay,
    ): void => {
        /* Logical indexing (single argument) */
        if (indexList.length === 1 && MultiArray.isLogicalIndex(indexList[0])) {
            const mask = MultiArray.logicalMaskFromIndexArgument(indexList[0]);
            const entry = scope.resolveName(id);
            if (!entry || !(entry.node instanceof MultiArray)) {
                throw new EvalError(`${id}(_): invalid matrix indexing.`);
            }
            const M = entry.node;
            const indices = MultiArray.logicalMaskToIndexList(M, mask, id);
            const linearizedRight = MultiArray.linearize(right);
            const values = field.length > 0 && linearizedRight.length === 0 ? [right] : linearizedRight;
            const isDelete = values.length === 0;
            /* Logical deletion */
            if (isDelete) {
                const linear = MultiArray.linearize(M);
                const removeSet = new Set(indices);
                const resultLinear = linear.filter((_, i) => !removeSet.has(i));
                let result: MultiArray;
                if (MultiArray.isRowVector(M)) {
                    result = MultiArray.toRowVector(resultLinear);
                } else {
                    result = MultiArray.toColumnVector(resultLinear);
                }
                M.array = result.array;
                M.dimension = result.dimension;
                return;
            }
            /* Assignment (uses unified helper) */
            MultiArray.applyLinearAssignment(M, indices, values, field);
            return;
        }
        /* Numerical indexing (standard) */
        MultiArray.setElementsNumerical(scope, id, field, indexList, right, input, interpreter);
    };

    /**
     * Delete elements from a MultiArray using MATLAB-compatible semantics.
     *
     * This function implements deletion via empty assignment:
     *   A(I) = []
     *
     * Supported modes:
     *
     * 1) Linear deletion
     *    - Triggered when a single index is provided (A(I))
     *    - Indices are resolved in column-major linear order
     *    - Result is a vector:
     *        - Preserves orientation if A is already a vector
     *        - Falls back to column vector otherwise
     *
     * 2) Dimension-based deletion (subscript indexing)
     *    Examples:
     *        A(:, j)   → remove columns
     *        A(i, :)   → remove rows
     *        A(:, :, k) → remove slices (N-D)
     *
     *    Rules (MATLAB-compatible):
     *    - Exactly ONE dimension may differ from a full slice (:)
     *    - All other dimensions must be complete (i.e., ":" behavior)
     *    - The size of the affected dimension is reduced accordingly
     *
     * Behavior details:
     * - Indices are first normalized via computeIndexingStructure
     * - Subscripts (including "end") are resolved via parseSubscript
     * - Linear indices are collected through iterateWithLinearIndex
     * - Deletion is performed by filtering the linearized data and rebuilding
     *   the array with updated dimensions
     *
     * Error conditions:
     * - Empty index list → RangeError
     * - More than one non-colon dimension → RangeError
     * - No effective deletion dimension → RangeError
     *
     * Notes:
     * - Linear deletion is delegated to applyDeletionFromIndices
     * - N-D deletion reconstructs the array in column-major order
     * - Structure fields are preserved during deletion
     *
     * @param M Target MultiArray (modified in-place)
     * @param indexList Raw index expressions (logical or numeric)
     * @param input Optional original input string (used for error context)
     * @param interpreter Optional interpreter (used to resolve expressions like "end")
     */
    public static readonly deleteElements = (M: MultiArray, indexList: IndexArgument[], input?: string, interpreter?: RuntimeDisplay): void => {
        if (indexList.length === 0) {
            throw new RangeError('invalid empty index list.');
        }
        const idx = MultiArray.computeIndexingStructure(M.dimension, indexList);
        /* Linear case → direct delegation */
        if (idx.isLinear) {
            const indices = MultiArray.collectLinearIndices(idx, M.dimension, input, interpreter);
            MultiArray.applyDeletionFromIndices(M, indices);
            return;
        }
        /* MATLAB validation: only one dimension can not be ":" */
        let nonColonDim = -1;
        for (let d = 0; d < idx.argsLength.length; d++) {
            if (idx.argsLength[d] !== M.dimension[d]) {
                if (nonColonDim !== -1) {
                    throw new RangeError('a null assignment can only have one non-colon index');
                }
                nonColonDim = d;
            }
        }
        if (nonColonDim === -1) {
            throw new RangeError('a null assignment can only have one non-colon index');
        }
        /* Collect linear indices */
        const indices = MultiArray.collectLinearIndices(idx, M.dimension, input, interpreter);
        const removeSet = new Set(indices);
        /* Reconstruct array (N-D) */
        const newDimension = M.dimension.slice();
        newDimension[nonColonDim] = 0;
        const linear = MultiArray.linearize(M);
        const kept: ElementType[] = [];
        for (let i = 0; i < linear.length; i++) {
            if (!removeSet.has(i)) {
                kept.push(linear[i]);
            }
        }
        /* Rebuild dimension */
        const sliceSize = linear.length / M.dimension[nonColonDim];
        const newSize = kept.length / sliceSize;
        newDimension[nonColonDim] = newSize;
        const result = new MultiArray(newDimension);
        let k = 0;
        for (let i = 0; i < kept.length; i++) {
            const [p, q] = MultiArray.subscriptToMultiArrayRowColumn(result.dimension, MultiArray.linearIndexToSubscript(result.dimension, i));
            result.array[MultiArrayStorage.rowColumnIndex(result.dimension, p, q)] = kept[k++];
        }
        MultiArray.setType(result);
        M.array = result.array;
        M.dimension = result.dimension;
    };

    /**
     * Factory function that creates MATLAB-compatible reduction functions
     * (e.g., sum, prod, min, max, all, any) using MultiArray.reduce.
     * @param callback Binary operation applied elementwise along dimension.
     * @param type
     * @param initial Optional initial value for reduction.
     * @returns A function (M, DIM?) -> ElementType or MultiArray
     */
    public static readonly reduceFactory = (callback: ReduceCallbackOrComparisonType, type: ReduceType, initial?: ReduceInitialType): ReduceHandlerType => {
        switch (type as ReduceType) {
            case 'reduce':
                /* Non-accumulative standard reduce. */
                if (typeof initial !== 'undefined') {
                    return (M: ElementType, DIM?: ElementType): ElementType => {
                        const MA = MultiArray.scalarToMultiArray(M);
                        const dim =
                            typeof DIM !== 'undefined'
                                ? Complex.realToNumber(MultiArray.firstElement(DIM as ElementType) as ComplexType) - 1
                                : Math.max(0, MultiArray.firstNonSingleDimension(MA));
                        return MultiArray.reduce(dim, MA, callback as ReduceCallbackType, initial);
                    };
                } else {
                    return (M: ElementType, DIM?: ElementType): ElementType => {
                        const MA = MultiArray.scalarToMultiArray(M);
                        const dim =
                            typeof DIM !== 'undefined'
                                ? Complex.realToNumber(MultiArray.firstElement(DIM as ElementType) as ComplexType) - 1
                                : Math.max(0, MultiArray.firstNonSingleDimension(MA));
                        return MultiArray.reduce(dim, MA, callback as ReduceCallbackType);
                    };
                }
            case 'cumulative':
                /* Cumulative functions. */
                if (typeof initial !== 'undefined') {
                    return (M: ElementType, DIM?: ElementType): ElementType => {
                        const MA = MultiArray.scalarToMultiArray(M);
                        const dim =
                            typeof DIM !== 'undefined' ? Complex.realToNumber(MultiArray.firstElement(DIM as ElementType) as ComplexType) - 1 : MultiArray.firstNonSingleDimension(MA);

                        const result = MultiArray.alongDimensionMap(
                            dim,
                            MA,
                            ((acc?: ElementType) => (element: ElementType, d: number) => {
                                acc = d === 0 ? (callback as ReduceCallbackType)(initial, element) : (callback as ReduceCallbackType)(acc, element);
                                return acc;
                            })(undefined),
                        );
                        MultiArray.setType(result);
                        return result;
                    };
                } else {
                    return (M: ElementType, DIM?: ElementType): ElementType => {
                        const MA = MultiArray.scalarToMultiArray(M);
                        const dim =
                            typeof DIM !== 'undefined' ? Complex.realToNumber(MultiArray.firstElement(DIM as ElementType) as ComplexType) - 1 : MultiArray.firstNonSingleDimension(MA);

                        const result = MultiArray.alongDimensionMap(
                            dim,
                            MA,
                            ((acc?: ElementType) => (element: ElementType, d: number) => {
                                acc = d === 0 ? (element as ElementType) : (callback as ReduceCallbackType)(acc, element);
                                return acc;
                            })(undefined),
                        );
                        MultiArray.setType(result);
                        return result;
                    };
                }
            case 'cumcomparison':
                return (M: ElementType, DIM?: ElementType): MultiArray | NodeReturnList | undefined => {
                    const MA = MultiArray.scalarToMultiArray(M);
                    const dim = DIM ? Complex.realToNumber(MultiArray.firstElement(DIM as ElementType) as ComplexType) - 1 : MultiArray.firstNonSingleDimension(MA);
                    const indexM = new MultiArray(MA.dimension);
                    let best: ComplexType;
                    let bestIndex: ComplexType;
                    const resultM = MultiArray.alongDimensionMap(dim, MA, (element, d, i, j) => {
                        if (d === 0) {
                            best = element as ComplexType;
                            bestIndex = Complex.one();
                        } else {
                            if (Complex.realToNumber(Complex[callback as ReduceComparisonType](element as ComplexType, best))) {
                                best = element as ComplexType;
                                bestIndex = Complex.create(d + 1);
                            }
                        }
                        indexM.array[MultiArrayStorage.rowColumnIndex(indexM.dimension, i, j)] = bestIndex;
                        return best;
                    });
                    MultiArray.setType(resultM);
                    MultiArray.setType(indexM);
                    return nodeBoundedReturnList(
                        2,
                        (evaluated: ReturnHandlerResult, index: number): ElementType => {
                            if (evaluated.length === 1) return MultiArray.MultiArrayToScalar(resultM);
                            if (evaluated.length === 2) return MultiArray.MultiArrayToScalar(index === 0 ? resultM : indexM);
                            throw new EvalError('unreachable cumulative comparison return-list selector branch.');
                        },
                        (length: number): ReturnHandlerResult => ({ length }),
                    );
                };
            case 'comparison':
                const op = (callback as ReduceComparisonType) === 'lt' ? 'min' : 'max';
                return (...args: ElementType[]): MultiArray | NodeReturnList | undefined => {
                    const minMaxAlongDimension = (M: MultiArray, dimension: number) => {
                        /* It reduces the matrix along one dimension, storing values and indices. */
                        const reduced = MultiArray.reduceToArray(dimension, M);
                        const resultM = new MultiArray(reduced.dimension);
                        const indexM = new MultiArray(reduced.dimension);
                        for (let i = 0; i < MultiArrayStorage.rowCount(indexM); i++) {
                            for (let j = 0; j < MultiArrayStorage.row(indexM, i).length; j++) {
                                const arrayLine = reduced.array[MultiArrayStorage.rowColumnIndex(reduced.dimension, i, j)];
                                if (!MultiArray.isReducedComplexArrayLine(arrayLine)) {
                                    throw new Error(`${op}: invalid reduced array slot.`);
                                }
                                let best = arrayLine[0];
                                let bestIndex = 1;
                                for (let d = 1; d < arrayLine.length; d++) {
                                    const curr = arrayLine[d];
                                    if (Complex.realToNumber(Complex[callback as ReduceComparisonType](curr, best))) {
                                        best = curr;
                                        bestIndex = d + 1;
                                    }
                                }
                                resultM.array[MultiArrayStorage.rowColumnIndex(resultM.dimension, i, j)] = best;
                                indexM.array[MultiArrayStorage.rowColumnIndex(indexM.dimension, i, j)] = Complex.create(bestIndex);
                            }
                        }
                        MultiArray.setType(resultM);
                        MultiArray.setType(indexM);
                        return nodeBoundedReturnList(
                            2,
                            (evaluated: ReturnHandlerResult, index: number): ElementType => {
                                if (evaluated.length === 1) return MultiArray.MultiArrayToScalar(resultM);
                                if (evaluated.length === 2) return MultiArray.MultiArrayToScalar(index === 0 ? resultM : indexM);
                                throw new EvalError('unreachable comparison return-list selector branch.');
                            },
                            (length: number): ReturnHandlerResult => ({ length }),
                        );
                    };
                    switch (args.length) {
                        case 1: {
                            const M = MultiArray.scalarToMultiArray(args[0]);
                            const dim = MultiArray.firstNonSingleDimension(M);
                            return minMaxAlongDimension(M, dim);
                        }
                        case 2: {
                            const A = MultiArray.scalarToMultiArray(args[0]);
                            const B = args[1];
                            /* If the second argument is a real scalar → treat it as a dimension. */
                            if (MultiArray.isScalar(B)) {
                                const dim = MultiArray.testInteger(B as ComplexType, 'reduceFactory', 'dimension', [1, Infinity]) - 1;
                                return minMaxAlongDimension(A, dim);
                            }
                            /* If it's an array, perform an element-by-element operation. */
                            const Bm = MultiArray.scalarToMultiArray(B);
                            return MultiArray.elementWiseOperation((op + 'Wise') as TBinaryOperationName, A, Bm);
                        }
                        case 3: {
                            /* min(M, [], dim) */
                            if (!MultiArray.isEmpty(args[1])) {
                                throw new Error(`${op}: second argument must be [] or omitted`);
                            }
                            const M = MultiArray.scalarToMultiArray(args[0]);
                            const dim = Complex.realToNumber(MultiArray.firstElement(args[2]) as ComplexType) - 1;
                            return minMaxAlongDimension(M, dim);
                        }
                        default:
                            throwInvalidCallError(op);
                    }
                };
            default:
                throw TypeError(`reduceFactory: invalid type argument: ${type}`);
        }
    };
}

export { type ElementType, type IndexArgument, MultiArray };
export default { MultiArray };
