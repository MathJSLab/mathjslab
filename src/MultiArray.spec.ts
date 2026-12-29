/// <reference types="jest" />
import { MultiArrayStorage } from './MultiArrayStorage';
import { presentationRows } from '../test/helpers/ArrayStorage';
import path from 'node:path';
import { ComplexDecimal } from './ComplexDecimal';
import { Interpreter } from './Interpreter';
import { MultiArray } from './MultiArray';
import { Complex, type ComplexType } from './Complex';
import { CharString } from './CharString';
import { executeList } from './ParserTestUtils';

let interpreter: Interpreter;

const __filenameMatch = __filename.match(new RegExp(`.*\\${path.sep}([^\\${path.sep}]+)\\.spec\\.([cm]?[jt]s)\$`))!;
const unitName = __filenameMatch[1];
const testExtension = __filenameMatch[2];

const realLine = (line: unknown): number[] => {
    expect(Array.isArray(line)).toBe(true);
    return (line as unknown[]).map((value) => {
        if (!Complex.isInstanceOf(value)) {
            throw new TypeError('Expected reduced line element to be a complex scalar.');
        }
        return Complex.realToNumber(value);
    });
};

const realScalar = (value: unknown): number => {
    if (!Complex.isInstanceOf(value)) {
        throw new TypeError('Expected complex scalar.');
    }
    return Complex.realToNumber(value);
};

const makeNumberedPages = (): MultiArray =>
    new MultiArray(
        [2, 3, 2],
        [
            [1, 3, 5],
            [2, 4, 6],
            [7, 9, 11],
            [8, 10, 12],
        ].map((row) => row.map((value) => Complex.create(value))),
    );

describe(`${unitName} unit test (.${testExtension} test file).`, () => {
    beforeEach(async () => {
        interpreter = Interpreter.Create();
    });

    describe('Logical order and shape characterization', () => {
        // Coordinate-coded values and literal expectations do not use the index translators as an oracle.
        it.each([
            { dimension: [2, 3, 2], expected: [111, 112, 121, 122, 131, 132, 211, 212, 221, 222, 231, 232] },
            { dimension: [2, 2, 2, 2], expected: [1111, 1112, 1121, 1122, 1211, 1212, 1221, 1222, 2111, 2112, 2121, 2122, 2211, 2212, 2221, 2222] },
            { dimension: [2, 2, 2, 1, 2], expected: [11111, 11112, 11121, 11122, 11211, 11212, 11221, 11222, 21111, 21112, 21121, 21122, 21211, 21212, 21221, 21222] },
        ])('linearizes $dimension in column-major order', ({ dimension, expected }) => {
            const array = new MultiArray(dimension, (...subscript) => Complex.create(subscript.reduce((value, coordinate, axis) => value + coordinate * 10 ** axis, 0)));

            expect(array.dimension).toEqual(dimension);
            expect(MultiArray.linearize(array).map(realScalar)).toEqual(expected);
            expect(MultiArray.toFlatArray(array).map(realScalar)).toEqual(expected);
        });

        it.each([
            {
                dimension: [2, 3, 2],
                points: [
                    { index: 0, subscript: [1, 1, 1], position: [0, 0] },
                    { index: 1, subscript: [2, 1, 1], position: [1, 0] },
                    { index: 2, subscript: [1, 2, 1], position: [0, 1] },
                    { index: 5, subscript: [2, 3, 1], position: [1, 2] },
                    { index: 6, subscript: [1, 1, 2], position: [2, 0] },
                    { index: 11, subscript: [2, 3, 2], position: [3, 2] },
                ],
            },
            {
                dimension: [2, 3, 2, 2],
                points: [
                    { index: 0, subscript: [1, 1, 1, 1], position: [0, 0] },
                    { index: 6, subscript: [1, 1, 2, 1], position: [2, 0] },
                    { index: 12, subscript: [1, 1, 1, 2], position: [4, 0] },
                    { index: 23, subscript: [2, 3, 2, 2], position: [7, 2] },
                ],
            },
            {
                dimension: [2, 3, 2, 1, 2],
                points: [
                    { index: 0, subscript: [1, 1, 1, 1, 1], position: [0, 0] },
                    { index: 6, subscript: [1, 1, 2, 1, 1], position: [2, 0] },
                    { index: 12, subscript: [1, 1, 1, 1, 2], position: [4, 0] },
                    { index: 23, subscript: [2, 3, 2, 1, 2], position: [7, 2] },
                ],
            },
        ])('converts independent index fixtures for $dimension in both directions', ({ dimension, points }) => {
            for (const { index, subscript, position } of points) {
                expect(MultiArray.linearIndexToSubscript(dimension, index)).toEqual(subscript);
                expect(MultiArray.subscriptToLinearIndex(dimension, subscript)).toBe(index);
                // These assertions deliberately characterize the current public backing-storage coordinates.
                expect(MultiArray.linearIndexToMultiArrayRowColumn(dimension[0], dimension[1], index)).toEqual(position);
                expect(MultiArray.subscriptToMultiArrayRowColumn(dimension, subscript)).toEqual(position);
                expect(MultiArray.rowColumnToLinearIndex(dimension, position[0], position[1])).toBe(index);
                expect(MultiArray.rowColumnToSubscript(dimension, position[0], position[1])).toEqual(subscript);
            }
        });

        it.each([{ dimension: [0, 0] }, { dimension: [0, 3] }, { dimension: [3, 0] }, { dimension: [0, 3, 2] }, { dimension: [2, 0, 2] }, { dimension: [2, 3, 0] }])(
            'preserves the empty shape $dimension',
            ({ dimension }) => {
                const originalDimension = dimension.slice();
                const array = new MultiArray(dimension);

                expect(dimension).toEqual(originalDimension);
                expect(array.dimension).toEqual(originalDimension);
                expect(MultiArray.isEmpty(array)).toBe(true);
                expect(MultiArray.linearLength(array)).toBe(0);
                expect(MultiArray.linearize(array)).toEqual([]);
                expect(MultiArray.toFlatArray(array)).toEqual([]);
            },
        );

        it.each([
            { dimension: [1, 1, 1], normalized: [1, 1], length: 1 },
            { dimension: [1, 3, 1], normalized: [1, 3], length: 3 },
            { dimension: [3, 1, 1], normalized: [3, 1], length: 3 },
            { dimension: [2, 1, 2, 1, 1], normalized: [2, 1, 2], length: 4 },
        ])('normalizes only trailing singleton axes of $dimension', ({ dimension, normalized, length }) => {
            const array = new MultiArray(dimension);

            expect(array.dimension).toEqual(normalized);
            expect(MultiArray.linearize(array).map(realScalar)).toEqual(new Array(length).fill(0));
        });

        it.each(['number', 'decimal'] as const)('copies storage and mutable numeric elements with the %s backend', (engine) => {
            const previous = Complex.engine;
            try {
                Complex.engine = engine;
                const source = makeNumberedPages();
                for (const copy of [MultiArray.copy(source), source.copy()]) {
                    expect(copy.dimension).toEqual([2, 3, 2]);
                    expect(copy.dimension).not.toBe(source.dimension);
                    expect(copy.array).not.toBe(source.array);
                    expect(presentationRows(copy)[0]).not.toBe(presentationRows(source)[0]);
                    expect(copy.array[MultiArrayStorage.rowColumnIndex(copy.dimension, 0, 0)]).not.toBe(source.array[MultiArrayStorage.rowColumnIndex(source.dimension, 0, 0)]);
                    expect(MultiArray.linearize(copy).map(realScalar)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
                    Complex.realSet(copy.array[MultiArrayStorage.rowColumnIndex(copy.dimension, 0, 0)] as ComplexType, 99);
                    expect(realScalar(source.array[MultiArrayStorage.rowColumnIndex(source.dimension, 0, 0)])).toBe(1);
                }
            } finally {
                Complex.engine = previous;
            }
        });

        it('renders logical rows and page labels in MathML', () => {
            const mathML = MultiArray.unparseMathML(makeNumberedPages(), interpreter);

            expect(mathML.match(/<mn>\d+<\/mn>/g)).toEqual([
                '<mn>1</mn>',
                '<mn>3</mn>',
                '<mn>5</mn>',
                '<mn>2</mn>',
                '<mn>4</mn>',
                '<mn>6</mn>',
                '<mn>1</mn>',
                '<mn>7</mn>',
                '<mn>9</mn>',
                '<mn>11</mn>',
                '<mn>8</mn>',
                '<mn>10</mn>',
                '<mn>12</mn>',
                '<mn>2</mn>',
            ]);
            expect(mathML.match(/<msub>/g)).toHaveLength(2);
        });
    });

    describe('Current storage contracts and pre-existing divergences', () => {
        // These characterize the existing implementation, not a proposed layout or corrected MATLAB/Octave behavior.
        it('presents rows page by page while linearize and flatten retain their distinct N-D orders', () => {
            const array = makeNumberedPages();

            expect(presentationRows(array).map(realLine)).toEqual([
                [1, 3, 5],
                [2, 4, 6],
                [7, 9, 11],
                [8, 10, 12],
            ]);
            expect(MultiArray.linearize(array).map(realScalar)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
            expect(MultiArray.flatten(array).map(realScalar)).toEqual([1, 2, 7, 8, 3, 4, 9, 10, 5, 6, 11, 12]);
        });

        it('keeps the distinct pageSlice and setPage axis conventions', () => {
            const array = makeNumberedPages();

            expect(MultiArray.pageSlice(array, 0).map(realLine)).toEqual([
                [1, 8],
                [2, 3],
                [7, 4],
            ]);
            MultiArray.setPage(
                array,
                1,
                [
                    [13, 15, 17],
                    [14, 16, 18],
                ].map((row) => row.map((value) => Complex.create(value))),
            );
            expect(array.dimension).toEqual([2, 3, 2]);
            expect(MultiArray.linearize(array).map(realScalar)).toEqual([1, 2, 3, 4, 5, 6, 13, 14, 15, 16, 17, 18]);
        });

        it('keeps prefix logical strides distinct from the suffix-based getStride helper', () => {
            const array = makeNumberedPages();

            expect(MultiArray.computeStrides(array.dimension)).toEqual([1, 2, 6]);
            expect([MultiArray.getStride(array, 0), MultiArray.getStride(array, 1), MultiArray.getStride(array, 2)]).toEqual([6, 2, 1]);
        });

        it('records fromFlatArray allocating physical slots for an empty higher axis', () => {
            const array = new MultiArray([2, 3, 0]);
            expect(array.array).toEqual([]);

            MultiArray.fromFlatArray(array, []);

            expect(array.dimension).toEqual([2, 3, 0]);
            expect(MultiArray.isEmpty(array)).toBe(true);
            expect(array.array).toEqual(new Array(6).fill(undefined));
            expect(MultiArray.linearLength(array)).toBe(6);
        });

        it('records reshape copying elements only when its first two dimensions stay unchanged', () => {
            const source = makeNumberedPages();
            const sameLeadingShape = MultiArray.reshape(source, [2, 3, 1, 2]);
            const differentLeadingShape = MultiArray.reshape(source, [3, 2, 2]);

            expect(sameLeadingShape.array[MultiArrayStorage.rowColumnIndex(sameLeadingShape.dimension, 0, 0)]).not.toBe(
                source.array[MultiArrayStorage.rowColumnIndex(source.dimension, 0, 0)],
            );
            expect(differentLeadingShape.array).not.toBe(source.array);
            expect(differentLeadingShape.array[MultiArrayStorage.rowColumnIndex(differentLeadingShape.dimension, 0, 0)]).toBe(
                source.array[MultiArrayStorage.rowColumnIndex(source.dimension, 0, 0)],
            );
            Complex.realSet(differentLeadingShape.array[MultiArrayStorage.rowColumnIndex(differentLeadingShape.dimension, 0, 0)] as ComplexType, 99);
            expect(realScalar(source.array[MultiArrayStorage.rowColumnIndex(source.dimension, 0, 0)])).toBe(99);
            expect(realScalar(sameLeadingShape.array[MultiArrayStorage.rowColumnIndex(sameLeadingShape.dimension, 0, 0)])).toBe(1);
        });

        it('exposes an adopted first row but copies row-vector positions in toRowVector', () => {
            const row = [Complex.one(), Complex.two()];
            const adopted = MultiArray.firstRow(row);
            const copiedPositions = MultiArray.toRowVector(row);

            expect(MultiArray.fromRowVector(adopted)).toBe(row);
            expect(MultiArray.fromRowVector(copiedPositions)).not.toBe(row);
            expect(copiedPositions.array[MultiArrayStorage.rowColumnIndex(copiedPositions.dimension, 0, 0)]).toBe(row[0]);
            row[0] = Complex.create(99);
            expect(realScalar(adopted.array[MultiArrayStorage.rowColumnIndex(adopted.dimension, 0, 0)])).toBe(99);
            expect(realScalar(copiedPositions.array[MultiArrayStorage.rowColumnIndex(copiedPositions.dimension, 0, 0)])).toBe(1);
        });
    });

    describe('Behavior', () => {
        it('ComplexDecimal should be defined', () => {
            expect(ComplexDecimal).toBeDefined();
        });

        it('MultiArray should be defined', () => {
            expect(MultiArray).toBeDefined();
        }, 100);

        it('Empty arrays should be false in logical conditions.', () => {
            expect(Complex.realEquals(MultiArray.toLogical(MultiArray.emptyArray()), 0)).toBe(true);
            expect(Complex.realEquals(MultiArray.emptyArray().toLogical(), 0)).toBe(true);
        });

        it('Numeric array operations should reject malformed nonnumeric elements.', () => {
            const malformed = new MultiArray([1, 1], CharString.create('x'));

            expect(() => MultiArray.toLogical(malformed)).toThrow('toLogical: expected numeric array element.');
            expect(() => malformed.toLogical()).toThrow('toLogical: expected numeric array element.');
            expect(() => MultiArray.isComplexMultiArray(malformed)).toThrow('isComplexMultiArray: expected numeric array element.');
            expect(() => MultiArray.haveAnyComplex(malformed)).toThrow('haveAnyComplex: expected numeric array element.');
            expect(() => MultiArray.pageSlice(malformed, 0)).toThrow('pageSlice: expected numeric array element.');
            expect(() => MultiArray.toFlatArray(malformed)).toThrow('toFlatArray: expected numeric array element.');
        });

        it('Array-local shape predicates should remain limited to MultiArray values.', () => {
            expect(MultiArray.isScalar(Complex.one())).toBe(true);
            expect(MultiArray.isVector(Complex.one())).toBe(false);
            expect(MultiArray.isMatrix(Complex.one())).toBe(true);
            expect(MultiArray.isRowVector(MultiArray.firstRow([Complex.one(), Complex.two()]))).toBe(true);
            expect(MultiArray.isVector(MultiArray.firstRow([Complex.one(), Complex.two()]))).toBe(true);
            expect(MultiArray.isColumnVector(MultiArray.toColumnVector([Complex.one(), Complex.two()]))).toBe(true);
            expect(MultiArray.isEmpty(MultiArray.emptyArray())).toBe(true);
        });

        it('Copy should preserve empty structure-array field schemas.', () => {
            const emptyStruct = MultiArray.emptyArray();
            emptyStruct.type = MultiArray.STRUCTURE;
            emptyStruct.emptyStructureFields = ['a', 'b'];

            const staticCopy = MultiArray.copy(emptyStruct);
            const instanceCopy = emptyStruct.copy();
            emptyStruct.emptyStructureFields.push('c');

            expect(staticCopy.emptyStructureFields).toEqual(['a', 'b']);
            expect(instanceCopy.emptyStructureFields).toEqual(['a', 'b']);
        });

        it('Indexing should preserve empty structure-array field schemas.', () => {
            const emptyStruct = MultiArray.emptyArray();
            emptyStruct.type = MultiArray.STRUCTURE;
            emptyStruct.emptyStructureFields = ['a', 'b'];

            const colonSelected = MultiArray.getElements(emptyStruct, 'emptyStruct', [], [MultiArray.toColumnVector([])]) as MultiArray;
            const logicalSelected = MultiArray.getElements(emptyStruct, 'emptyStruct', [], [MultiArray.emptyArray()]) as MultiArray;

            expect(colonSelected.dimension).toEqual([0, 1]);
            expect(colonSelected.emptyStructureFields).toEqual(['a', 'b']);
            expect(logicalSelected.emptyStructureFields).toEqual(['a', 'b']);
        });

        it('Interpreter should be defined', () => {
            expect(Interpreter).toBeDefined();
        }, 100);

        it('MultiArray.haveAnyComplex — complex matrix detection', () => {
            const A = interpreter.Execute('[1,2,3;4,5,6;7,8,9]').list[0] as MultiArray;
            expect(MultiArray.haveAnyComplex(A)).toBe(false);
            const B = interpreter.Execute(`[ 1+2i,   2,        3;
                                              4,   5- i,     6;
                                              7,   8,    10+3i ]`).list[0] as MultiArray;
            expect(MultiArray.haveAnyComplex(B)).toBe(true);
        });

        it('reduceToArray should collect reduced dimension values without changing source elements.', () => {
            const A = interpreter.Execute('[1, 2; 3, 4]').list[0] as MultiArray;
            const byColumn = MultiArray.reduceToArray(0, A);
            const byRow = MultiArray.reduceToArray(1, A);
            const unchangedRank = MultiArray.reduceToArray(2, A);

            expect(byColumn.dimension).toEqual([1, 2]);
            expect(presentationRows(byColumn)[0].map(realLine)).toEqual([
                [1, 3],
                [2, 4],
            ]);
            expect(byRow.dimension).toEqual([2, 1]);
            expect(presentationRows(byRow).map((row) => realLine(row[0]))).toEqual([
                [1, 2],
                [3, 4],
            ]);
            expect(unchangedRank.dimension).toEqual([2, 2]);
            expect(presentationRows(unchangedRank).map((row) => row.map(realLine))).toEqual([
                [[1], [2]],
                [[3], [4]],
            ]);
        });

        it('logical indexing should reject malformed logical masks before selection.', () => {
            const A = interpreter.Execute('[1, 2; 3, 4]').list[0] as MultiArray;
            const mask = new MultiArray([1, 1]);
            mask.type = Complex.LOGICAL;
            mask.array[MultiArrayStorage.rowColumnIndex(mask.dimension, 0, 0)] = undefined;

            expect(() => MultiArray.getElements(A, 'A', [], [mask])).toThrow('A: invalid logical index.');
        });

        it('linearize should preserve column-major order across pages.', () => {
            const array = new MultiArray([2, 2, 2], (row, column, page) => Complex.create(row * 100 + column * 10 + page));

            expect(MultiArray.linearize(array).map(realScalar)).toEqual([111, 211, 121, 221, 112, 212, 122, 222]);
        });

        it('linearize should match column-major offsets derived from presentation row/column coordinates.', () => {
            for (const dimension of [
                [2, 3],
                [2, 2, 2],
                [2, 3, 2, 2],
            ]) {
                const array = new MultiArray(dimension, (...subscript) => Complex.create(MultiArray.subscriptToLinearIndex(dimension, subscript) + 1));

                const expected = Array.from({ length: MultiArray.linearLength(array) }, (_, index) => {
                    const [row, column] = MultiArray.linearIndexToMultiArrayRowColumn(dimension[0], dimension[1], index);
                    return realScalar(array.array[MultiArrayStorage.rowColumnIndex(array.dimension, row, column)]);
                });

                expect(MultiArray.linearize(array).map(realScalar)).toEqual(expected);
            }
        });

        it('mapBroadcasted should preserve N-D singleton expansion in logical linear order.', () => {
            const left = new MultiArray([2, 1, 2], (...subscript) => Complex.create(100 * subscript[0] + 10 * subscript[1] + subscript[2]));
            const right = new MultiArray([1, 3, 1], (...subscript) => Complex.create(subscript[0] + 10 * subscript[1] + 100 * subscript[2]));
            const result = MultiArray.mapBroadcasted(left, right, 'test', (leftValue, rightValue) => Complex.add(leftValue as ComplexType, rightValue as ComplexType));

            expect(result.dimension).toEqual([2, 3, 2]);
            expect(MultiArray.linearize(result).map(realScalar)).toEqual([222, 322, 232, 332, 242, 342, 223, 323, 233, 333, 243, 343]);
            expect(() => MultiArray.mapBroadcasted(new MultiArray([2, 2]), new MultiArray([3, 2]), 'test', () => Complex.zero())).toThrow(
                'test: nonconformant arguments (op1 is 2x2, op2 is 3x2).',
            );
        });

        it('subscript indexing should preserve selected N-D slices in page storage.', () => {
            const array = new MultiArray([2, 2, 2], (...subscript) => Complex.create(MultiArray.subscriptToLinearIndex([2, 2, 2], subscript) + 1));
            const colon = MultiArray.toColumnVector([Complex.one(), Complex.two()]);
            const firstPage = MultiArray.getElements(array, 'array', [], [colon, colon, Complex.one()]);
            const secondPage = MultiArray.getElements(array, 'array', [], [colon, colon, Complex.create(2)]);

            expect(firstPage).toBeInstanceOf(MultiArray);
            expect(secondPage).toBeInstanceOf(MultiArray);
            expect((firstPage as MultiArray).dimension).toEqual([2, 2]);
            expect((secondPage as MultiArray).dimension).toEqual([2, 2]);
            expect(MultiArray.linearize(firstPage as MultiArray).map(realScalar)).toEqual([1, 2, 3, 4]);
            expect(MultiArray.linearize(secondPage as MultiArray).map(realScalar)).toEqual([5, 6, 7, 8]);
        });

        it('subscript deletion should preserve N-D storage after removing one dimension slice.', () => {
            const array = new MultiArray([2, 2, 3], (...subscript) => Complex.create(MultiArray.subscriptToLinearIndex([2, 2, 3], subscript) + 1));
            const colon = MultiArray.toColumnVector([Complex.one(), Complex.two()]);

            MultiArray.deleteElements(array, [colon, colon, Complex.create(2)]);

            expect(array.dimension).toEqual([2, 2, 2]);
            expect(MultiArray.linearize(array).map(realScalar)).toEqual([1, 2, 3, 4, 9, 10, 11, 12]);
        });

        it('N-D expansion should preserve existing elements in logical column-major order.', () => {
            const array = new MultiArray([2, 2, 2], (...subscript) => Complex.create(MultiArray.subscriptToLinearIndex([2, 2, 2], subscript) + 1));

            MultiArray.expand(array, [2, 2, 3]);

            expect(array.dimension).toEqual([2, 2, 3]);
            expect(MultiArray.linearize(array).map(realScalar)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 0, 0, 0, 0]);
        });

        it('reshape should preserve cell-array semantics when rebuilding storage.', () => {
            const cells = MultiArray.firstRow([Complex.one(), Complex.two(), Complex.create(3), Complex.create(4)], true);
            const reshaped = MultiArray.reshape(cells, [1, 2, 2]);

            expect(reshaped.isCell).toBe(true);
            expect(reshaped.dimension).toEqual([1, 2, 2]);
            expect(MultiArray.linearize(reshaped).map(realScalar)).toEqual([1, 2, 3, 4]);
        });

        it('The determinant must be correctly calculated', () => {
            expect(executeList(interpreter, 'det([1:3;4:6;7:9])').list[0].re.toNumber()).toBe(-0);
            expect(executeList(interpreter, 'det([2,1,-3; 3,2,4; 2,5,-2])').list[0].re.toNumber()).toBe(-67);
            expect(executeList(interpreter, 'det([-7,6,3,1; -9,1,6,4; -8,-4,3,6; -5,5,9,2])').list[0].re.toNumber()).toBe(-444);
        }, 1000);
    });
});
