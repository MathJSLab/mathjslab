import { type BuiltInFunctionParameter, type BuiltInFunctionSignature, type FunctionSignatureEntry } from './AST';
import { CharString } from './CharString';
import { Complex, type ComplexType } from './Complex';
import { MultiArray, type ElementType } from './MultiArray';
import { MultiArrayStorage } from './MultiArrayStorage';

/** Vector-sample linear interpolation using the active numeric backend throughout. */
export class Interpolation {
    /** Rejects cells, nonnumeric values and (when requested) nonvector shapes. */
    private static numeric(value: ElementType, vector = false): MultiArray {
        if (!Complex.isInstanceOf(value) && !MultiArray.isInstanceOf(value)) throw new EvalError('interp1: expected numeric input.');
        const array = MultiArray.scalarToMultiArray(value);
        if (array.isCell || (vector && (array.dimension.length !== 2 || !array.dimension.includes(1))) || MultiArray.linearize(array).some((item) => !Complex.isInstanceOf(item))) {
            throw new EvalError('interp1: expected numeric input with vector X and V.');
        }
        return array;
    }

    /**
     * Interpolates finite vector samples at real query points, preserving query shape.
     * X must be strictly monotone; V may be complex. Outside points use NaN,
     * a scalar fill, or the endpoint segment when the fifth input is 'extrap'.
     * NaN queries propagate; infinite queries and implicit-X forms are rejected.
     */
    public static interp1 = (...args: ElementType[]): ElementType => {
        if (args.length < 3 || args.length > 5) throw new EvalError('interp1: expected X,V,Xq[,linear[,extrapolation]].');
        const [nodes, samples, queries, method, extension] = args;
        if (method !== undefined && (!CharString.isInstanceOf(method) || method.str !== 'linear')) throw new EvalError('interp1: only the linear method is supported.');
        let fill = Complex.create(NaN);
        let extrapolate = false;
        if (extension !== undefined) {
            if (CharString.isInstanceOf(extension)) {
                if (extension.str !== 'extrap') throw new EvalError('interp1: extrapolation must be extrap or a numeric scalar.');
                extrapolate = true;
            } else {
                const values = MultiArray.linearize(Interpolation.numeric(extension));
                if (values.length !== 1) throw new EvalError('interp1: extrapolation fill must be a numeric scalar.');
                fill = values[0] as ComplexType;
            }
        }
        const x = MultiArray.linearize(Interpolation.numeric(nodes, true)) as ComplexType[];
        const v = MultiArray.linearize(Interpolation.numeric(samples, true)) as ComplexType[];
        const q = Interpolation.numeric(queries);
        if (x.length < 2 || x.length !== v.length) throw new EvalError('interp1: X and V must have equal lengths of at least two.');
        if (x.some((value) => !Complex.imagIsZero(value) || !Complex.realIsFinite(value))) throw new EvalError('interp1: X must be finite and real.');
        if (v.some((value) => !Complex.realIsFinite(value) || !Complex.imagIsFinite(value))) throw new EvalError('interp1: V must be finite.');
        if (MultiArray.linearize(q).some((value) => !Complex.imagIsZero(value as ComplexType) || (!Complex.realIsFinite(value as ComplexType) && !Complex.realIsNaN(value as ComplexType)))) {
            throw new EvalError('interp1: Xq must be real and finite or NaN.');
        }
        const increasing = Complex.realLessThan(x[0], x[1].re);
        for (let k = 1; k < x.length; k++) {
            if (!(increasing ? Complex.realLessThan(x[k - 1], x[k].re) : Complex.realGreaterThan(x[k - 1], x[k].re))) {
                throw new EvalError('interp1: X must be strictly increasing or decreasing; duplicates and unsorted nodes are unsupported.');
            }
        }
        // Reverse private lists only, preserving caller-owned arrays and elements.
        if (!increasing) {
            x.reverse();
            v.reverse();
        }
        const evaluate = (point: ComplexType): ComplexType => {
            if (Complex.realIsNaN(point)) return Complex.create(NaN);
            const outside = Complex.realLessThan(point, x[0].re) || Complex.realGreaterThan(point, x[x.length - 1].re);
            if (outside && !extrapolate) return Complex.copy(fill);
            let lo = 0;
            let hi = x.length - 1;
            while (hi - lo > 1) {
                const mid = Math.floor((lo + hi) / 2);
                if (Complex.realLessThan(point, x[mid].re)) hi = mid;
                else lo = mid;
            }
            // Exact knots are copied, avoiding rounding and zero times overflow.
            if (Complex.realEquals(point, x[lo].re)) return Complex.copy(v[lo]);
            if (Complex.realEquals(point, x[hi].re)) return Complex.copy(v[hi]);
            let width = Complex.sub(x[hi], x[lo]);
            let offset = Complex.sub(point, x[lo]);
            if (!Complex.realIsFinite(width)) {
                // Finite, opposite-sign binary64 coordinates can have an infinite span.
                width = Complex.sub(Complex.rdiv(x[hi], Complex.two()), Complex.rdiv(x[lo], Complex.two()));
                offset = Complex.sub(Complex.rdiv(point, Complex.two()), Complex.rdiv(x[lo], Complex.two()));
            }
            const t = Complex.rdiv(offset, width);
            return Complex.add(Complex.mul(Complex.sub(Complex.one(), t), v[lo]), Complex.mul(t, v[hi]));
        };
        const result = new MultiArray(q.dimension);
        result.array = MultiArrayStorage.mapRowOrder(q, (_value, _column, _row, _rowIndex) => ((point) => evaluate(point as ComplexType))(_value));
        MultiArray.setType(result);
        return MultiArray.MultiArrayToScalar(result);
    };

    private static readonly numericParameter: BuiltInFunctionParameter = { name: 'value', classes: ['double', 'logical'], validators: ['numericOrLogical'] };
    /** Explicit-coordinate, single-output linear interpolation signatures. */
    public static readonly signature: BuiltInFunctionSignature = {
        inputs: [3, 4, 5].map((arity) => ({
            arity,
            parameters: [
                Interpolation.numericParameter,
                Interpolation.numericParameter,
                Interpolation.numericParameter,
                ...(arity >= 4 ? [{ name: 'method', classes: ['char', 'string'] }] : []),
                ...(arity === 5 ? [{ name: 'extrapolation' }] : []),
            ],
        })),
        outputs: { arity: 1 },
    };
    public static readonly functions: Record<string, FunctionSignatureEntry> = {
        interp1: { func: Interpolation.interp1, signature: Interpolation.signature },
    };
}
