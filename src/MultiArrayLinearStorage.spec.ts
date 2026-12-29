import { LAPACKunused } from './LAPACKunused';
import { BLAS } from './BLAS';
import { Complex, type ComplexType } from './Complex';
import { MultiArray, type ElementType } from './MultiArray';
import { MultiArrayStorage } from './MultiArrayStorage';
import { MatrixStorage } from './MatrixStorage';
import { LAPACK } from './LAPACK';
import { type MatrixRef } from './ArrayReference';
import { RuntimeValueCodec } from './RuntimeValueCodec';
import { CharString } from './CharString';

const real = (value: ElementType) => Complex.realToNumber(value as ComplexType);

describe.each(['number', 'decimal'] as const)('Linear MultiArray representation (%s)', (backend) => {
    let previous: typeof Complex.engine;
    beforeEach(() => {
        previous = Complex.engine;
        Complex.engine = backend;
    });
    afterEach(() => {
        Complex.engine = previous;
    });

    it.each([
        [2, 3],
        [2, 3, 2],
        [2, 1, 3, 2],
        [2, 3, 1, 2, 2],
        [1, 2, 2, 1, 2, 2],
    ])('stores every logical position directly for shape %j', (...dimensions: number[]) => {
        const M = new MultiArray(dimensions, (...subscripts) => Complex.create(MultiArray.subscriptToLinearIndex(dimensions, subscripts) + 1));
        const count = dimensions.reduce((a, b) => a * b, 1);
        expect(M.array).toHaveLength(count);
        expect(M.array.map(real)).toEqual(Array.from({ length: count }, (_, i) => i + 1));
        for (let i = 0; i < count; i++) {
            const subscript = MultiArray.linearIndexToSubscript(M.dimension, i);
            expect(MultiArray.subscriptToLinearIndex(M.dimension, subscript)).toBe(i);
            const selected = MultiArray.getElements(M, 'M', [], [Complex.create(i + 1)]);
            expect(MultiArray.firstElement(selected)).toBe(M.array[i]);
        }
    });

    it.each([
        [0, 3],
        [2, 0],
        [2, 3, 0],
        [2, 1, 3, 0],
    ])('keeps an empty canonical allocation for shape %j', (...dimensions: number[]) => {
        const M = new MultiArray(dimensions);
        expect(M.array).toEqual([]);
        expect(MultiArray.linearLength(M)).toBe(0);
        expect(MultiArray.isEmpty(M)).toBe(true);
    });

    it('preserves allocation and initialization distinctions of a one-axis host constructor', () => {
        const M = new MultiArray([2]);
        expect(M.dimension).toEqual([2, 1]);
        expect(M.array.length).toBe(2);
        expect(MultiArray.linearize(M)).toEqual([undefined, undefined]);
        expect(MultiArrayStorage.mapRowOrder(M, (value) => value)).toEqual(new Array(2));
    });

    it('borrows pages, columns and rows from the very same canonical data', () => {
        const M = new MultiArray([2, 3, 2], (...s) => Complex.create(MultiArray.subscriptToLinearIndex([2, 3, 2], s) + 1));
        const page = MultiArrayStorage.matrix(M, 1),
            column = MatrixStorage.column(page, 1),
            row = MultiArrayStorage.row(M, 2);
        expect(page.data).toBe(M.array);
        expect(column.data).toBe(M.array);
        expect(row.data).toBe(M.array);
        expect(page.offset).toBe(6);
        expect(column.offset).toBe(8);
        expect(row.offset).toBe(6);
        expect(row.increment).toBe(2);
        column.data[column.offset] = Complex.create(90);
        expect(real(M.array[8])).toBe(90);
        const retained = page.data;
        MultiArray.expand(M, [3, 3, 2]);
        expect(page.data).toBe(retained);
        expect(page.data).not.toBe(M.array);
    });

    it('keeps external codec row order distinct from internal column order', () => {
        const M = new MultiArray([2, 3, 2], (...s) => Complex.create(MultiArray.subscriptToLinearIndex([2, 3, 2], s) + 1));
        const encoded = RuntimeValueCodec.encode(M);
        if (encoded.type !== 'array' || !encoded.packed) throw Error('Expected packed fixture');
        expect(Array.from(encoded.packed.real)).toEqual([1, 3, 5, 2, 4, 6, 7, 9, 11, 8, 10, 12]);
        const decoded = RuntimeValueCodec.decode(encoded) as MultiArray;
        expect(decoded.array.map(real)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
        expect(RuntimeValueCodec.encode(decoded)).toEqual(encoded);
    });

    // ML-D01 records the retired pitch-dependent access/copy/codec observations.
    // Public rejection is not a correction of algorithms on that retired state.
    it.each(['constructor', 'assignRows'] as const)('rejects overwide N-D rows at the %s boundary', (mode) => {
        const rows = [[1, 2], [3], [4], [5]].map((row) => row.map((value) => Complex.create(value)));
        const M = new MultiArray([2, 1, 2]);
        let caught: unknown;
        try {
            if (mode === 'constructor') new MultiArray([2, 1, 2], rows);
            else MultiArrayStorage.assignRows(M, rows);
        } catch (error) {
            caught = error;
        }
        expect(caught).toBeInstanceOf(RangeError);
        expect((caught as Error).message).toBe('MultiArray: row 1 has 2 columns; expected at most 1.');
    });

    // ML-D02 retains the former heterogeneous wire sequence in the migration record.
    it.each(['constructor', 'assignRows'] as const)('rejects overwide heterogeneous cell rows at the %s boundary', (mode) => {
        const rows = [[Complex.one(), new CharString('overflow', "'")], [Complex.two()], [Complex.create(3)], [Complex.create(4)]];
        const M = new MultiArray([2, 1, 2], undefined, true);
        let caught: unknown;
        try {
            if (mode === 'constructor') new MultiArray([2, 1, 2], rows, true);
            else MultiArrayStorage.assignRows(M, rows);
        } catch (error) {
            caught = error;
        }
        expect(caught).toBeInstanceOf(RangeError);
        expect((caught as Error).message).toBe('MultiArray: row 1 has 2 columns; expected at most 1.');
    });

    // ML-D03 retains the former expanded-row wire result, not a current input contract.
    it('rejects a later N-D input row extended by an earlier copy', () => {
        const rows: ElementType[][] = [[Complex.one()], [Complex.create(3)], [Complex.create(4)], [Complex.create(5)]];
        let copies = 0;
        rows[0][0] = {
            type: 1,
            copy: () => {
                copies++;
                rows[1].push(Complex.create(6));
                return Complex.one();
            },
        };
        let caught: unknown;
        try {
            new MultiArray([2, 1, 2], rows);
        } catch (error) {
            caught = error;
        }
        expect(caught).toBeInstanceOf(RangeError);
        expect((caught as Error).message).toBe('MultiArray: row 2 has 2 columns; expected at most 1.');
        expect(copies).toBe(1);
        expect(rows[1]).toHaveLength(2);
    });

    it.each([5, 6, 7])('encodes every allocated slot of an extended canonical array of length %i', (length) => {
        const M = new MultiArray([2, 2]);
        M.array = Array.from({ length }, (_, i) => Complex.create(i + 1));
        const wire = RuntimeValueCodec.encode(M);
        if (wire.type !== 'array' || !wire.packed) throw Error('Expected packed fixture');
        expect(Array.from(wire.packed.real)).toEqual([1, 3, 2, 4, 5, 7, 6].filter((value) => value <= length));
        expect(wire.dimensions).toEqual([2, 2]);
    });

    // ML-D04a/b/c retain the former wider-page fixtures and their wire observations.
    it.each([
        [2, 1, 2],
        [2, 1, 1, 2],
        [2, 1, 2, 1, 2],
    ])('rejects the retired overwide row input through higher dimensions %j', (...dimensions: number[]) => {
        const count = dimensions.reduce((a, b) => a * b, 1);
        const rows = Array.from({ length: count }, (_, r) => [Complex.create(r + 1), Complex.create(r + 11)]);
        let caught: unknown;
        try {
            new MultiArray(dimensions, rows);
        } catch (error) {
            caught = error;
        }
        expect(caught).toBeInstanceOf(RangeError);
        expect((caught as Error).message).toBe('MultiArray: row 1 has 2 columns; expected at most 1.');
    });

    it('skips holes without dropping later slots in a partial final page', () => {
        const M = new MultiArray([2, 2]);
        M.array = [1, 2, 3, 4, 5, 6].map((value) => Complex.create(value));
        delete M.array[4];
        const wire = RuntimeValueCodec.encode(M);
        if (wire.type !== 'array' || !wire.packed) throw Error('Expected packed fixture');
        expect(Array.from(wire.packed.real)).toEqual([1, 3, 2, 4, 6]);
    });

    it.each(['left', 'right'] as const)('retains broadcast traversal when a callback changes %s dimensions', (side) => {
        const A = new MultiArray(
            [2, 2],
            [
                [1, 3],
                [2, 4],
            ].map((row) => row.map((value) => Complex.create(value))),
        );
        const B = MultiArray.copy(A);
        const seen: number[] = [];
        const result = MultiArray.mapBroadcasted(A, B, 'probe', (left, right) => {
            seen.push(real(side === 'left' ? left : right));
            if (seen.length === 1) (side === 'left' ? A : B).dimension = [1, 4];
            return Complex.one();
        });
        expect(seen).toEqual([1, 2, 3, 4]);
        expect(result.dimension).toEqual([2, 2]);
    });

    it.each(['rawMap', 'rawMapRowColumn', 'rawMapLinearIndex'] as const)('%s retains metadata from the captured storage after replacement', (method) => {
        const M = new MultiArray(
            [2, 2],
            [
                [1, 3],
                [2, 4],
            ].map((row) => row.map((value) => Complex.create(value))),
        );
        const replacement = new MultiArray([3]).array;
        let first = true;
        const result = MultiArray[method](M, (value: ElementType) => {
            if (first) {
                first = false;
                M.array = replacement;
            }
            return value;
        });
        expect(M.array).toBe(replacement);
        expect(MultiArrayStorage.rowCount(result)).toBe(2);
        expect(MultiArray.linearize(result).map(real)).toEqual([1, 2, 3, 4]);
        expect(MultiArray.unparse(result, { Unparse: (value: ElementType) => String(real(value)) } as never)).toBe('[1,3;\n2,4]');
    });

    it('permutes rows and columns on all pages while retaining canonical storage', () => {
        const M = new MultiArray([2, 3, 2], (...s) => Complex.create(MultiArray.subscriptToLinearIndex([2, 3, 2], s) + 1)),
            data = M.array;
        LAPACK.laswp_rows(M, 0, 1);
        expect(M.array).toBe(data);
        expect(M.array.map(real)).toEqual([2, 1, 4, 3, 6, 5, 8, 7, 10, 9, 12, 11]);
        LAPACK.laswp_cols(M, 0, 2);
        expect(M.array.map(real)).toEqual([6, 5, 4, 3, 2, 1, 12, 11, 10, 9, 8, 7]);
    });

    it('retains factorization mutation, pivots and copied solver inputs', () => {
        const A = new MultiArray(
            [2, 2],
            [
                [2, 1],
                [1, 3],
            ].map((row) => row.map((value) => Complex.create(value))),
        );
        const descriptor = MultiArrayStorage.matrix(A) as MatrixRef<ComplexType>;
        const { LU, piv, info } = LAPACK.getrf(descriptor);
        expect(LU).toBe(descriptor);
        expect(piv).toEqual([0, 1]);
        expect(info).toBe(0);
        const B = new MultiArray([2, 1], [[Complex.one()], [Complex.two()]]),
            before = B.array.slice();
        const X = LAPACK.getrs(LU, piv, MultiArrayStorage.matrix(B) as MatrixRef<ComplexType>);
        expect(B.array).toEqual(before);
        expect(X.data).not.toBe(B.array);
        expect(real(X.data[0])).toBeCloseTo(0.2);
        expect(real(X.data[1])).toBeCloseTo(0.6);
    });
    it.each([1, 2])('retains blocked factorization behavior in a borrowed submatrix with panel width %i', (blockSize) => {
        const compact = new MultiArray(
            [3, 3],
            [
                [4, 1, 2],
                [1, 5, 1],
                [2, 1, 6],
            ].map((row) => row.map((value) => Complex.create(value))),
        );
        const parent = new MultiArray([6, 7], Complex.create(-999));
        const region = MatrixStorage.submatrix(MultiArrayStorage.matrix(parent) as MatrixRef<ComplexType>, 1, 2, 3, 3);
        const selected = new Set<number>();
        for (let c = 0; c < 3; c++)
            for (let r = 0; r < 3; r++) {
                const position = region.offset + r + c * region.leadingDimension;
                selected.add(position);
                region.data[position] = Complex.copy(compact.array[r + c * 3] as ComplexType);
            }
        const data = parent.array;
        const expected = LAPACK.getrf(MultiArrayStorage.matrix(compact) as MatrixRef<ComplexType>, blockSize);
        const actual = LAPACK.getrf(region, blockSize);
        expect(actual.LU).toBe(region);
        expect(actual.LU.data).toBe(data);
        expect(parent.array).toBe(data);
        expect(actual.piv).toEqual(expected.piv);
        expect(actual.info).toBe(expected.info);
        expect(actual.swaps).toBe(expected.swaps);
        for (let c = 0; c < 3; c++)
            for (let r = 0; r < 3; r++) {
                const actualValue = region.data[region.offset + r + c * region.leadingDimension];
                const expectedValue = compact.array[r + c * 3] as ComplexType;
                expect([actualValue.re.valueOf(), actualValue.im.valueOf(), actualValue.type]).toEqual([expectedValue.re.valueOf(), expectedValue.im.valueOf(), expectedValue.type]);
            }
        expect(data.filter((_value, position) => !selected.has(position)).map(real)).toEqual(new Array(data.length - selected.size).fill(-999));
    });

    it('retains first-column extraction for non-vector and multidimensional host inputs', () => {
        const M = new MultiArray([2, 3, 2], (...subscripts) => Complex.create(MultiArray.subscriptToLinearIndex([2, 3, 2], subscripts) + 1));
        const column = MultiArray.fromColumnVector(M);
        expect(column.map(real)).toEqual([1, 2, 7, 8]);
        expect(column[2]).toBe(M.array[6]);
        expect(MultiArray.fromColumnVector(new MultiArray([2, 0]))).toEqual([undefined, undefined]);
        expect(MultiArray.fromRowVector(new MultiArray([0, 3]))).toBeUndefined();
        expect(MultiArray.fromRowVector(new MultiArray([2, 0]))).toEqual([]);
    });

    it('preserves legacy empty-input rejections instead of extending numerical domains', () => {
        const empty = MatrixStorage.create<ComplexType>(0, 0);
        expect(() => BLAS.axpy(Complex.one(), empty, empty)).toThrow(TypeError);
        expect(() => BLAS.trsm(empty, empty)).toThrow('BLAS.trsm: A must be square.');
        expect(() => BLAS.gemm_block(empty, empty, empty, Complex.one(), Complex.zero())).toThrow('output dimension mismatch');
        expect(() => LAPACK.getrf(empty)).toThrow(TypeError);
        expect(() => MultiArray.flatten(new MultiArray([0, 0]))).toThrow(TypeError);
        expect(() => new MultiArray([0x100000000, 0])).toThrow(RangeError);
        expect(LAPACK.is_hermitian(empty)).toBe(true);
    });

    it('retains syntax row lengths as metadata without allocating a second value layout', () => {
        const syntax = MultiArray.firstRow([Complex.one()], true);
        MultiArray.appendRow(syntax, [Complex.two(), Complex.create(3)]);
        expect(syntax.array.length).toBe(4);
        expect(syntax.array[0]).toBeDefined();
        expect(syntax.array[1]).toBeDefined();
        expect(2 in syntax.array).toBe(false);
        expect(real(syntax.array[3])).toBe(3);
        expect([...MultiArrayStorage.rowReferences(syntax)].map((row) => row.length)).toEqual([1, 2]);
        expect([...MultiArrayStorage.rowReferences(syntax)].every((row) => row.data === syntax.array)).toBe(true);
        const copy = syntax.copy();
        expect([...MultiArrayStorage.rowReferences(copy)].map((row) => row.length)).toEqual([1, 2]);
    });

    it('extends a legacy one-axis empty row when canonical positions are initialized', () => {
        const M = new MultiArray([2]);
        expect(MultiArray.flatten(M)).toEqual([]);
        const callback = jest.fn((value: ElementType) => value);
        const mapped = MultiArray.alongDimensionMap(5, M, callback);
        expect(callback).not.toHaveBeenCalled();
        expect(MultiArray.flatten(mapped)).toEqual([]);
        expect(mapped.type).toBe(-Infinity);
        MultiArray.fromFlatArray(M, [Complex.one(), Complex.two()]);
        expect(MultiArray.flatten(M).map(real)).toEqual([1, 2]);
        expect(MultiArray.rawMap(M, (value) => value).array.map(real)).toEqual([1, 2]);
    });
    it('keeps real-valued numerical work matrices column-major in the retained Jacobi helper', () => {
        const result = LAPACKunused.numeric_jacobi_symmetric_dense([2, 3], [1, 0], 1000);
        const values = result.Dnum.slice().sort((a, b) => a - b);
        expect(values[0]).toBeCloseTo((5 - Math.sqrt(5)) / 2, 10);
        expect(values[1]).toBeCloseTo((5 + Math.sqrt(5)) / 2, 10);
        expect(result.Vnum.rows).toBe(2);
        expect(result.Vnum.columns).toBe(2);
        expect(result.Vnum.data.length).toBe(4);
    });
    it('preserves the legacy normalized shape and empty allocation of an explicit empty host shape', () => {
        const M = new MultiArray([]);
        expect(M.dimension).toEqual([1, 1]);
        expect(M.array).toEqual([]);
        expect(MultiArray.linearLength(M)).toBe(0);
        expect(MultiArray.linearize(M)).toEqual([]);
        expect(MultiArray.isEmpty(M)).toBe(false);
        expect(() => MultiArray.flatten(M)).toThrow(TypeError);
    });
});
