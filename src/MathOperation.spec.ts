/// <reference types="jest" />
import { MultiArrayStorage } from './MultiArrayStorage';
import { presentationRows } from '../test/helpers/ArrayStorage';
import path from 'node:path';
import { CharString } from './CharString';
import { Complex, type ComplexType } from './Complex';
import { FunctionHandle } from './FunctionHandle';
import { MathOperation } from './MathOperation';
import { MultiArray } from './MultiArray';
import { Structure } from './Structure';

const __filenameMatch = __filename.match(new RegExp(`.*\\${path.sep}([^\\${path.sep}]+)\\.spec\\.([cm]?[jt]s)\$`))!;
const unitName = __filenameMatch[1];
const testExtension = __filenameMatch[2];

const createRealMatrix = (values: number[][]): MultiArray => {
    const result = new MultiArray([values.length, values[0].length]);
    for (let i = 0; i < values.length; i++) {
        for (let j = 0; j < values[i].length; j++) {
            result.array[MultiArrayStorage.rowColumnIndex(result.dimension, i, j)] = Complex.create(values[i][j]);
        }
    }
    return result;
};

const expectRealMatrix = (actual: MultiArray, expected: number[][]): void => {
    expect(actual.dimension).toEqual([expected.length, expected[0].length]);
    for (let i = 0; i < expected.length; i++) {
        for (let j = 0; j < expected[i].length; j++) {
            expect(Complex.realToNumber(actual.array[MultiArrayStorage.rowColumnIndex(actual.dimension, i, j)] as ComplexType)).toBeCloseTo(expected[i][j], 10);
            expect(Complex.imagToNumber(actual.array[MultiArrayStorage.rowColumnIndex(actual.dimension, i, j)] as ComplexType)).toBeCloseTo(0, 10);
        }
    }
};

describe(`${unitName} unit test (.${testExtension} test file).`, () => {
    describe('Behavior', () => {
        it(`${unitName} and its generic methods should be defined.`, () => {
            expect(MathOperation).toBeDefined();
            expect(MathOperation.copy).toBeDefined();
            expect(MathOperation.mand).toBeDefined();
            expect(MathOperation.mor).toBeDefined();
        });

        it('MathOperation.unaryOperations and its methods should be defined', () => {
            expect(MathOperation.unaryOperations).toBeDefined();
            expect(MathOperation.uplus).toBeDefined();
            expect(MathOperation.uminus).toBeDefined();
            expect(MathOperation.not).toBeDefined();
            expect(MathOperation.transpose).toBeDefined();
            expect(MathOperation.ctranspose).toBeDefined();
        });

        it('MathOperation.binaryOperations and its methods should be defined', () => {
            expect(MathOperation.binaryOperations).toBeDefined();
            expect(MathOperation.minus).toBeDefined();
            expect(MathOperation.mod).toBeDefined();
            expect(MathOperation.rem).toBeDefined();
            expect(MathOperation.rdivide).toBeDefined();
            expect(MathOperation.mrdivide).toBeDefined();
            expect(MathOperation.ldivide).toBeDefined();
            expect(MathOperation.mldivide).toBeDefined();
            expect(MathOperation.power).toBeDefined();
            expect(MathOperation.mpower).toBeDefined();
            expect(MathOperation.lt).toBeDefined();
            expect(MathOperation.le).toBeDefined();
            expect(MathOperation.ge).toBeDefined();
            expect(MathOperation.gt).toBeDefined();
            expect(MathOperation.eq).toBeDefined();
            expect(MathOperation.ne).toBeDefined();
        });

        it('MathOperation.leftAssociativeMultipleOperations and its methods should be defined', () => {
            expect(MathOperation.leftAssociativeMultipleOperations).toBeDefined();
            expect(MathOperation.plus).toBeDefined();
            expect(MathOperation.times).toBeDefined();
            expect(MathOperation.mtimes).toBeDefined();
            expect(MathOperation.and).toBeDefined();
            expect(MathOperation.or).toBeDefined();
            expect(MathOperation.xor).toBeDefined();
        });

        it('MathOperation.mrdivide should solve matrix right division through the linear algebra layer', () => {
            const left = createRealMatrix([
                [2, 4],
                [6, 8],
            ]);
            const right = createRealMatrix([
                [2, 0],
                [0, 4],
            ]);

            expectRealMatrix(MathOperation.mrdivide(left, right) as MultiArray, [
                [1, 1],
                [3, 2],
            ]);
        });

        it('MathOperation.mldivide should solve matrix left division through the linear algebra layer', () => {
            const left = createRealMatrix([
                [2, 0],
                [0, 4],
            ]);
            const right = createRealMatrix([
                [2, 8],
                [6, 16],
            ]);

            expectRealMatrix(MathOperation.mldivide(left, right) as MultiArray, [
                [1, 4],
                [1.5, 4],
            ]);
        });

        it('MathOperation matrix division should reject nonconformant matrix dimensions', () => {
            expect(() => MathOperation.mrdivide(createRealMatrix([[1, 2]]), createRealMatrix([[1, 2, 3]]))).toThrow('operator /: nonconformant arguments');
            expect(() => MathOperation.mldivide(createRealMatrix([[1, 2, 3]]), createRealMatrix([[1], [2], [3]]))).toThrow('operator \\: nonconformant arguments');
        });

        it('MathOperation transpose should preserve character vector elements.', () => {
            const transpose = MathOperation.transpose(new CharString('ab', "'")) as MultiArray;
            const ctranspose = MathOperation.ctranspose(new CharString('ab', '"')) as MultiArray;

            expect(transpose.dimension).toEqual([2, 1]);
            expect(presentationRows(transpose).map((row) => (row[0] as CharString).str)).toEqual(['a', 'b']);
            expect(presentationRows(transpose).map((row) => (row[0] as CharString).quote)).toEqual(["'", "'"]);
            expect(ctranspose.dimension).toEqual([2, 1]);
            expect(presentationRows(ctranspose).map((row) => (row[0] as CharString).str)).toEqual(['a', 'b']);
            expect(presentationRows(ctranspose).map((row) => (row[0] as CharString).quote)).toEqual(['"', '"']);
        });

        it('MathOperation dispatchers should reject structure operands explicitly.', () => {
            const scalarStruct = new Structure({ x: Complex.create(1) });
            const structArray = MultiArray.firstRow([scalarStruct, Structure.copy(scalarStruct)], false);

            expect(() => MathOperation.plus(scalarStruct, Complex.create(1))).toThrow('operator + is not defined for struct operands.');
            expect(() => MathOperation.eq(scalarStruct, Structure.copy(scalarStruct))).toThrow('operator == is not defined for struct operands.');
            expect(() => MathOperation.mtimes(structArray, Complex.create(2))).toThrow('operator * is not defined for struct operands.');
            expect(() => MathOperation.mrdivide(Complex.create(2), scalarStruct)).toThrow('operator / is not defined for struct operands.');
            expect(() => MathOperation.mldivide(scalarStruct, Complex.create(2))).toThrow('operator \\ is not defined for struct operands.');
            expect(() => MathOperation.mpower(scalarStruct, Complex.create(2))).toThrow('operator ^ is not defined for struct operands.');
            expect(() => MathOperation.uminus(structArray)).toThrow('operator - is not defined for struct operands.');
            expect(() => MathOperation.not(scalarStruct)).toThrow('operator ~ is not defined for struct operands.');
            expect(() => MathOperation.not(structArray)).toThrow('operator ~ is not defined for struct operands.');
            expect(() => MathOperation.mand(scalarStruct, Complex.true())).toThrow('operator && is not defined for struct operands.');
            expect(() => MathOperation.mor(Complex.false(), structArray)).toThrow('operator || is not defined for struct operands.');
        });

        it('MathOperation.not should reject function handles instead of applying truthiness.', () => {
            const handle = FunctionHandle.create('sqrt');

            expect(() => MathOperation.not(handle)).toThrow('operator ~ is not defined for this operand.');
            expect(() => MathOperation.mand(handle, Complex.true())).toThrow('operator && is not defined for these operands.');
            expect(() => MathOperation.mor(Complex.false(), handle)).toThrow('operator || is not defined for these operands.');
            expect(() => MathOperation.mtimes(handle, Complex.one())).toThrow('operator * is not defined for these operands.');
            expect(() => MathOperation.mrdivide(Complex.one(), handle)).toThrow('operator / is not defined for these operands.');
            expect(() => MathOperation.mldivide(handle, Complex.one())).toThrow('operator \\ is not defined for these operands.');
        });

        it('MathOperation dispatchers should reject cell-array operands explicitly.', () => {
            const cellArray = MultiArray.firstRow([Complex.create(1), Complex.create(2)], true);

            expect(() => MathOperation.plus(cellArray, Complex.create(1))).toThrow('operator + is not defined for cell operands.');
            expect(() => MathOperation.times(Complex.create(2), cellArray)).toThrow('operator .* is not defined for cell operands.');
            expect(() => MathOperation.mtimes(cellArray, Complex.create(2))).toThrow('operator * is not defined for cell operands.');
            expect(() => MathOperation.mrdivide(Complex.create(2), cellArray)).toThrow('operator / is not defined for cell operands.');
            expect(() => MathOperation.mldivide(cellArray, Complex.create(2))).toThrow('operator \\ is not defined for cell operands.');
            expect(() => MathOperation.mpower(cellArray, Complex.create(2))).toThrow('operator ^ is not defined for cell operands.');
            expect(() => MathOperation.eq(cellArray, cellArray)).toThrow('operator == is not defined for cell operands.');
            expect(() => MathOperation.lt(cellArray, Complex.create(2))).toThrow('operator < is not defined for cell operands.');
            expect(() => MathOperation.and(cellArray, Complex.true())).toThrow('operator & is not defined for cell operands.');
            expect(() => MathOperation.not(cellArray)).toThrow('operator ~ is not defined for cell operands.');
            expect(() => MathOperation.mand(cellArray, Complex.true())).toThrow('operator && is not defined for cell operands.');
            expect(() => MathOperation.mor(Complex.false(), cellArray)).toThrow('operator || is not defined for cell operands.');
        });

        it('MathOperation.mpower should accept numeric scalar values stored in 1x1 matrices', () => {
            const matrix = createRealMatrix([
                [1, 1],
                [0, 1],
            ]);

            expectRealMatrix(MathOperation.mpower(matrix, createRealMatrix([[3]])) as MultiArray, [
                [1, 3],
                [0, 1],
            ]);
            expect(Complex.realToNumber(MathOperation.mpower(createRealMatrix([[2]]), Complex.create(3)) as ComplexType)).toBeCloseTo(8, 10);
            expect(Complex.realToNumber(MathOperation.mpower(Complex.create(2), createRealMatrix([[3]])) as ComplexType)).toBeCloseTo(8, 10);
            expect(Complex.realToNumber(MathOperation.mpower(createRealMatrix([[2]]), createRealMatrix([[3]])) as ComplexType)).toBeCloseTo(8, 10);
        });

        it('MathOperation.mpower should reject nonscalar matrix exponents', () => {
            const matrix = createRealMatrix([
                [1, 1],
                [0, 1],
            ]);

            expect(() => MathOperation.mpower(matrix, createRealMatrix([[1, 2]]))).toThrow("invalid exponent in '^'.");
        });

        it('MathOperation.mpower should compute scalar base with Hermitian matrix exponent', () => {
            expectRealMatrix(
                MathOperation.mpower(
                    Complex.create(2),
                    createRealMatrix([
                        [0, 1],
                        [1, 0],
                    ]),
                ) as MultiArray,
                [
                    [1.25, 0.75],
                    [0.75, 1.25],
                ],
            );
        });

        it('MathOperation.mpower should compute Hermitian matrix base with noninteger scalar exponent', () => {
            const sqrt3 = Math.sqrt(3);

            expectRealMatrix(
                MathOperation.mpower(
                    createRealMatrix([
                        [2, 1],
                        [1, 2],
                    ]),
                    Complex.create(0.5),
                ) as MultiArray,
                [
                    [(1 + sqrt3) / 2, (sqrt3 - 1) / 2],
                    [(sqrt3 - 1) / 2, (1 + sqrt3) / 2],
                ],
            );
        });

        it('MathOperation.mpower should reject unsupported scalar base matrix exponents', () => {
            expect(() => MathOperation.mpower(Complex.create(2), createRealMatrix([[1, 2, 3]]))).toThrow('operator ^: matrix exponent must be square when base is scalar.');
            expect(() =>
                MathOperation.mpower(
                    Complex.create(2),
                    createRealMatrix([
                        [1, 2],
                        [3, 4],
                    ]),
                ),
            ).toThrow("invalid exponent in '^'.");
        });
    });
});
