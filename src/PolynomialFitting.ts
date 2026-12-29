import { type BuiltInFunctionSignature, type FunctionSignatureEntry } from './AST';
import { Complex, type ComplexType } from './Complex';
import { LAPACK } from './LAPACK';
import { MultiArray, type ElementType } from './MultiArray';
import { MultiArrayStorage } from './MultiArrayStorage';

/** Single-output polynomial least squares on finite vector samples. */
export class PolynomialFitting {
    /** Copies a validated numeric vector into linear order without changing its elements. */
    private static vector(value: ElementType): ComplexType[] {
        if (!Complex.isInstanceOf(value) && !MultiArray.isInstanceOf(value)) throw new EvalError('polyfit: expected numeric vectors X and Y.');
        const array = MultiArray.scalarToMultiArray(value);
        const values = MultiArray.linearize(array);
        if (array.isCell || array.dimension.length !== 2 || !array.dimension.includes(1) || !values.length || values.some((item) => !Complex.isInstanceOf(item))) {
            throw new EvalError('polyfit: expected nonempty numeric row or column vectors.');
        }
        return values as ComplexType[];
    }

    private static magnitude(value: ComplexType): ComplexType {
        return Complex.realIsNegative(value) ? Complex.neg(value) : Complex.copy(value);
    }

    /** Largest absolute real/imaginary component, avoiding overflow in complex magnitudes. */
    private static scale(values: ComplexType[]): ComplexType {
        let scale = Complex.zero();
        for (const value of values) {
            for (const component of [Complex.real(value), Complex.imag(value)]) {
                const absolute = PolynomialFitting.magnitude(component);
                if (Complex.realGreaterThan(absolute, scale.re)) scale = absolute;
            }
        }
        return Complex.realIsZero(scale) ? Complex.one() : scale;
    }

    private static finite(value: ComplexType): ComplexType {
        if (!Complex.realIsFinite(value) || !Complex.imagIsFinite(value)) throw new EvalError('polyfit: numerical range exceeded while fitting or restoring coefficients.');
        return value;
    }

    /** Norm of a real, scaled design-column tail; values stay in the active backend. */
    private static norm(matrix: MultiArray, column: number, start: number): ComplexType {
        let sum = Complex.zero();
        for (let i = start; i < matrix.dimension[0]; i++) {
            const value = matrix.array[MultiArrayStorage.rowColumnIndex(matrix.dimension, i, column)] as ComplexType;
            sum = Complex.add(sum, Complex.mul(value, value));
        }
        return PolynomialFitting.finite(Complex.sqrt(sum));
    }

    /**
     * Fits an unweighted polynomial in the original X coordinate, returning descending
     * coefficients. Uses a scaled, column-equilibrated Vandermonde and pivoted QR;
     * insufficient numerical rank is an error, never a lower-degree fallback.
     * Only loop bounds/indices are converted to JavaScript numbers.
     */
    public static polyfit = (...args: ElementType[]): ElementType => {
        if (args.length !== 3) throw new EvalError('polyfit: expected X,Y,n and one output.');
        const x = PolynomialFitting.vector(args[0]);
        const y = PolynomialFitting.vector(args[1]);
        let degree = args[2];
        if (MultiArray.isInstanceOf(degree) && !degree.isCell && MultiArray.linearLength(degree) === 1) degree = MultiArray.firstElement(degree);
        if (
            !Complex.isInstanceOf(degree) ||
            degree.type === Complex.LOGICAL ||
            !Complex.imagIsZero(degree) ||
            !Complex.realIsFinite(degree) ||
            !Complex.realIsInteger(degree) ||
            Complex.realIsNegative(degree) ||
            !Complex.realLessThan(degree, x.length)
        )
            throw new EvalError('polyfit: degree must be a nonnegative integer scalar smaller than numel(X); logical masks are unsupported.');
        if (x.length !== y.length) throw new EvalError('polyfit: X and Y must have equal lengths.');
        if (x.some((value) => !Complex.imagIsZero(value) || !Complex.realIsFinite(value))) throw new EvalError('polyfit: X must be finite and real.');
        if (y.some((value) => !Complex.realIsFinite(value) || !Complex.imagIsFinite(value))) throw new EvalError('polyfit: Y must be finite.');
        const n = Complex.realToNumber(degree);
        const width = n + 1;
        const rows = x.length;
        const xScale = PolynomialFitting.scale(x);
        const yScale = PolynomialFitting.scale(y);
        // Last column is the RHS: reflect it with the design, without forming Q.
        const matrix = new MultiArray([rows, width + 1]);
        for (let i = 0; i < rows; i++) {
            const z = Complex.rdiv(x[i], xScale);
            matrix.array[MultiArrayStorage.rowColumnIndex(matrix.dimension, i, width - 1)] = Complex.one();
            for (let j = width - 2; j >= 0; j--)
                matrix.array[MultiArrayStorage.rowColumnIndex(matrix.dimension, i, j)] = Complex.mul(
                    matrix.array[MultiArrayStorage.rowColumnIndex(matrix.dimension, i, j + 1)] as ComplexType,
                    z,
                );
            matrix.array[MultiArrayStorage.rowColumnIndex(matrix.dimension, i, width)] = Complex.rdiv(y[i], yScale);
        }
        const columnScales = Array.from({ length: width }, (_, j) => PolynomialFitting.norm(matrix, j, 0));
        const rankError = () => new EvalError('polyfit: numerically rank-deficient design at the active backend precision.');
        for (let j = 0; j < width; j++) {
            if (Complex.realIsZero(columnScales[j])) throw rankError();
            for (let i = 0; i < rows; i++)
                matrix.array[MultiArrayStorage.rowColumnIndex(matrix.dimension, i, j)] = Complex.rdiv(
                    matrix.array[MultiArrayStorage.rowColumnIndex(matrix.dimension, i, j)] as ComplexType,
                    columnScales[j],
                );
        }
        // Arithmetic precision, deliberately independent of display precisionCompare.
        const epsilon = Complex.engine === 'number' ? Complex.create(Number.EPSILON) : Complex.create(`1e${1 - Complex.settings.precision}`);
        const tolerance = Complex.mul(Complex.create(Math.max(rows, width)), epsilon);
        const permutation = Array.from({ length: width }, (_, j) => j);
        for (let k = 0; k < width; k++) {
            let pivot = k;
            let largest = PolynomialFitting.norm(matrix, k, k);
            for (let j = k + 1; j < width; j++) {
                const norm = PolynomialFitting.norm(matrix, j, k);
                if (Complex.realGreaterThan(norm, largest.re)) {
                    largest = norm;
                    pivot = j;
                }
            }
            if (Complex.realLessThanOrEqualTo(largest, tolerance.re)) throw rankError();
            if (pivot !== k) {
                for (let i = 0; i < rows; i++)
                    [matrix.array[MultiArrayStorage.rowColumnIndex(matrix.dimension, i, k)], matrix.array[MultiArrayStorage.rowColumnIndex(matrix.dimension, i, pivot)]] = [
                        matrix.array[MultiArrayStorage.rowColumnIndex(matrix.dimension, i, pivot)],
                        matrix.array[MultiArrayStorage.rowColumnIndex(matrix.dimension, i, k)],
                    ];
                [permutation[k], permutation[pivot]] = [permutation[pivot], permutation[k]];
            }
            const { tau, v, alpha } = LAPACK.larfg('L', matrix, rows, k);
            LAPACK.larf('L', matrix, v, tau, k, k + 1);
            matrix.array[MultiArrayStorage.rowColumnIndex(matrix.dimension, k, k)] = alpha;
            for (let i = k + 1; i < rows; i++) matrix.array[MultiArrayStorage.rowColumnIndex(matrix.dimension, i, k)] = Complex.zero();
        }
        const solution = new Array<ComplexType>(width);
        for (let i = width - 1; i >= 0; i--) {
            let value = matrix.array[MultiArrayStorage.rowColumnIndex(matrix.dimension, i, width)] as ComplexType;
            for (let j = i + 1; j < width; j++) value = Complex.sub(value, Complex.mul(matrix.array[MultiArrayStorage.rowColumnIndex(matrix.dimension, i, j)] as ComplexType, solution[j]));
            solution[i] = PolynomialFitting.finite(Complex.rdiv(value, matrix.array[MultiArrayStorage.rowColumnIndex(matrix.dimension, i, i)] as ComplexType));
        }
        const coefficients = new Array<ComplexType>(width);
        for (let j = 0; j < width; j++) {
            const original = permutation[j];
            let value = PolynomialFitting.finite(Complex.mul(Complex.rdiv(solution[j], columnScales[original]), yScale));
            for (let power = 0; power < n - original; power++) value = PolynomialFitting.finite(Complex.rdiv(value, xScale));
            coefficients[original] = value;
        }
        return MultiArray.MultiArrayToScalar(MultiArray.toRowVector(coefficients));
    };

    /** Exactly three inputs, one coefficient output; diagnostics/normalization outputs are excluded. */
    public static readonly signature: BuiltInFunctionSignature = {
        inputs: {
            arity: 3,
            parameters: [
                { name: 'X', classes: ['double', 'logical'], validators: ['numericOrLogical'] },
                { name: 'Y', classes: ['double', 'logical'], validators: ['numericOrLogical'] },
                { name: 'n', classes: ['double'], validators: ['scalar', 'real', 'finite', 'integer', 'nonnegative'] },
            ],
        },
        outputs: { arity: 1 },
    };
    public static readonly functions: Record<string, FunctionSignatureEntry> = {
        polyfit: { func: PolynomialFitting.polyfit, signature: PolynomialFitting.signature },
    };
}
