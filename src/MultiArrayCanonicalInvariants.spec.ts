import { Complex, type ComplexType } from './Complex';
import { MultiArray, type ElementType } from './MultiArray';
import { MultiArrayStorage } from './MultiArrayStorage';
import { MatrixStorage } from './MatrixStorage';
import { LinearAlgebra } from './LinearAlgebra';
import { RuntimeValueCodec } from './RuntimeValueCodec';

// Independent mathematical oracles. Production translators/descriptors are subjects,
// never the source of expected offsets. This suite covers materialized regular values.
const real = (value: ElementType): number => Complex.realToNumber(value as ComplexType);
const offset = (shape: readonly number[], indices: readonly number[]): number => {
    let result = 0,
        stride = 1;
    for (let axis = 0; axis < shape.length; axis++) {
        result += indices[axis] * stride;
        stride *= shape[axis];
    }
    return result;
};
const coordinates = (shape: readonly number[], linear: number): number[] =>
    shape.map((size) => {
        const coordinate = linear % size;
        linear = Math.floor(linear / size);
        return coordinate;
    });
const generatedShapes = (): number[][] => {
    let state = 0x4d41544a;
    return Array.from({ length: 24 }, (_, example) =>
        Array.from({ length: 2 + (example % 5) }, () => {
            state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
            return 1 + (state % 3);
        }),
    );
};
const shapes = [[2, 3], [3, 2, 2], [2, 3, 1, 2], [2, 1, 3, 2, 2], [1, 2, 1, 2, 1, 3], ...generatedShapes()];

describe.each(['number', 'decimal'] as const)('Independent regular column-major invariants (%s)', (backend) => {
    let previous: typeof Complex.engine;
    beforeEach(() => {
        previous = Complex.engine;
        Complex.engine = backend;
    });
    afterEach(() => {
        Complex.engine = previous;
    });

    it.each(shapes.map((shape, example) => ({ shape, example })))('obeys the scalar offset formula and page/block boundaries: case $example, $shape', ({ shape }) => {
        const M = new MultiArray(shape, (...subscripts) =>
            Complex.create(
                offset(
                    shape,
                    subscripts.map((s) => s - 1),
                ) + 1,
            ),
        );
        const count = shape.reduce((a, b) => a * b, 1);
        expect(M.array.length).toBe(count);
        for (let linear = 0; linear < count; linear++) {
            const indices = coordinates(shape, linear);
            expect(offset(shape, indices)).toBe(linear);
            expect(real(M.array[linear])).toBe(linear + 1);
            expect(MultiArrayStorage.getLinear(M, linear)).toBe(M.array[linear]);
            expect(
                MultiArray.subscriptToLinearIndex(
                    shape,
                    indices.map((s) => s + 1),
                ),
            ).toBe(linear);
            expect(MultiArray.linearIndexToSubscript(shape, linear)).toEqual(indices.map((s) => s + 1));
        }
        let segment = 1;
        for (let axis = 0; axis < shape.length; axis++) {
            segment *= shape[axis];
            for (let start = 0; start < count; start += segment) {
                expect(real(M.array[start])).toBe(start + 1);
                expect(real(M.array[start + segment - 1])).toBe(start + segment);
            }
        }
        const pageLength = shape[0] * shape[1];
        for (let page = 0; page < count / pageLength; page++) {
            const view = MultiArrayStorage.matrix(M, page);
            expect(view.data).toBe(M.array);
            expect(view.offset).toBe(page * pageLength);
            expect(view.leadingDimension).toBe(shape[0]);
            for (let c = 0; c < shape[1]; c++)
                for (let r = 0; r < shape[0]; r++) {
                    expect(real(view.data[view.offset + r + c * view.leadingDimension])).toBe(page * pageLength + r + c * shape[0] + 1);
                }
        }
    });

    it.each([
        [2, 3, 2],
        [3, 2, 1, 2],
        [2, 1, 2, 1, 3],
    ])('preserves interpretation, wire output and direct page transposition after a slot copy for %j', (...shape: number[]) => {
        const count = shape.reduce((a, b) => a * b, 1);
        const M = new MultiArray(shape, (...subscripts) =>
            Complex.create(
                offset(
                    shape,
                    subscripts.map((s) => s - 1),
                ) + 1,
            ),
        );
        const original = M.array;
        const wire = RuntimeValueCodec.encode(M);
        M.array = M.array.slice();
        expect(M.array).not.toBe(original);
        M.array.forEach((value, i) => expect(value).toBe(original[i]));
        expect(RuntimeValueCodec.encode(M)).toEqual(wire);
        expect(MultiArray.linearize(M).map(real)).toEqual(Array.from({ length: count }, (_, i) => i + 1));
        const transposed = LinearAlgebra.pagetranspose(M);
        const expected = Array.from({ length: count }, (_, i) => {
            const page = Math.floor(i / (shape[0] * shape[1]));
            const local = i % (shape[0] * shape[1]);
            return page * shape[0] * shape[1] + Math.floor(local / shape[1]) + (local % shape[1]) * shape[0] + 1;
        });
        expect(transposed.array.map(real)).toEqual(expected);
        expect(LinearAlgebra.pagetranspose(transposed).array.map(real)).toEqual(original.map(real));
        const reshaped = MultiArray.reshape(M, [count, 1]);
        expect(reshaped.array.map(real)).toEqual(original.map(real));
        expect(MultiArray.reshape(reshaped, shape).array.map(real)).toEqual(original.map(real));
    });

    it('borrows nested sections with independently computed offsets and the parent leading dimension', () => {
        const M = new MultiArray([4, 5, 2], (r, c, p) => Complex.create((p - 1) * 20 + (c - 1) * 4 + r));
        const page = MultiArrayStorage.matrix(M, 1);
        const section = MatrixStorage.submatrix(page as import('./ArrayReference').MatrixRef<ComplexType>, 1, 1, 3, 4);
        const nested = MatrixStorage.submatrix(section, 1, 1, 2, 2);
        expect(nested.data).toBe(M.array);
        expect(nested.offset).toBe(30);
        expect(nested.leadingDimension).toBe(4);
        expect([0, 1].flatMap((c) => [0, 1].map((r) => real(nested.data[nested.offset + r + c * nested.leadingDimension])))).toEqual([31, 32, 35, 36]);
    });
});
