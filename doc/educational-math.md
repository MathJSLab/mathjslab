# Educational mathematical library: polynomial and sampled-data operations

This increment is motivated by existing application examples, rather than a
claim of complete MATLAB/Octave coverage. The modules share the selected
`Complex` backend and never downcast coefficients, sample values or spacings to
JavaScript number. Loop counts and native dimensions use number indices.

| Existing application example                               | Library operation and regression                                                               |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `programming/functions/horner-polynomial-function.m`       | `polyval([2,-3,0,5],[0,1,2])` gives `[5,4,9]`.                                                 |
| `programming/algorithms/polynomial-long-division.m`        | `conv([1,-1],[1,-2])` reconstructs `[1,-3,2]`.                                                 |
| `numerical-methods/calculus/centered-derivative.m`         | `polyder(p)` supplies the analytic polynomial derivative for finite-difference comparison.     |
| `numerical-methods/calculus/trapezoidal-integration.m`     | `trapz(x,x.^2)` replaces the manual weighted sum.                                              |
| `numerical-methods/calculus/romberg-first-extrapolation.m` | Two `trapz` resolutions produce the first extrapolation; `cumtrapz` exposes the partial areas. |

## Polynomial contracts

- `polyval(p,x)` applies Horner evaluation with descending-power coefficients.
  `p` is a numeric scalar, row or column vector; complex coefficients are
  supported. `x` may have any native numeric shape, including N-D and empty
  arrays; its shape is preserved. An empty polynomial evaluates to zero.
  Constant polynomials return their constant even at Inf/NaN points. Matrix
  polynomial evaluation, fit statistics, centering/scaling arguments and error
  estimates are not included; extra inputs/outputs are rejected.
- `polyder(p)` differentiates one coefficient vector and returns a row vector
  (or a native scalar for one coefficient). Leading exact zeros are removed.
  Empty/constant input yields zero. Product/quotient two-input forms and paired
  outputs are rejected in this subset.
- `conv(u,v[,shape])` performs direct linear convolution, including complex
  values. Shapes are exactly `full` (default), `same`, or `valid`. The full
  result is a row unless both inputs are columns, following the MATLAB R2026a
  orientation policy; cropped forms follow `u`. This differs from older MATLAB
  versions and some Octave orientation cases. `same` starts at the zero-based
  full-result offset `floor(length(v)/2)` and has `length(u)` entries. `valid`
  starts at `length(v)-1` and has `max(length(u)-length(v)+1,0)` entries. An
  empty second input gives an empty full result, and zeros of `length(u)` in
  cropped forms. The result does not trim leading/trailing polynomial zeros.
  Matrix/N-D convolution, circular convolution and FFT acceleration are outside
  this increment.

No algebraic reordering, fused multiply-add, class protocol callback or new
automatic precision policy is introduced. IEEE special values propagate through
performed operations; neither zero coefficients nor zero widths suppress NaNs.

## Sampled integration contracts

`trapz(Y)`, `trapz(X,Y)`, `trapz(Y,dim)` and `trapz(X,Y,dim)` use trapezoidal
panels; `cumtrapz` accepts the same forms and exposes cumulative sums. `Y` is a
numeric scalar or native numeric array, with complex values allowed. The
default dimension is the first whose size is not one (dimension 1 if all are
singleton). Explicit dimensions are restricted to `1:ndims(Y)`; larger
dimensions, matrix coordinates and dimension vectors are explicitly rejected.

Omitted X means unit spacing. Scalar X specifies spacing; otherwise it must be
a row/column coordinate vector matching the selected axis. Coordinates must be
finite and real; descending and repeated coordinates are accepted, giving
signed and zero-width panels. With two inputs, a scalar second argument and a
nonscalar first argument select `Y,dim`; other two-input calls select `X,Y`.
Use three arguments to disambiguate scalar observations.

`trapz` reduces the selected axis to size one; `cumtrapz` retains the input
shape and initializes each nonempty slice with zero. A zero- or one-element
slice has zero total area. Other empty dimensions remain empty: for example,
`trapz(zeros(0,3))` is `[0,0,0]`, `trapz([])` has shape `[1,0]`, and cumulative
empty arrays retain their shape. Endpoints are divided by two before addition
to avoid an avoidable overflow when both are large finite samples. Very tiny
subnormal endpoints can still underflow on the number backend. There is no
missing-value omission or compensated summation policy.

The polynomial and integration functions return one output, preserve their
inputs, and execute as indivisible numeric kernels. Argument evaluation uses
the existing retained machine: arguments with waits execute once, and
cancelling during an argument wait leaves its pending assignment untouched.
Completed effects are not rolled back. These functions do not accept an
integrand callback and are not adaptive quadrature.

## Polynomial least squares (single-output vector subset)

`p = polyfit(X,Y,n)` fits an unweighted degree-n polynomial to paired
observations, minimizing the sum of squared residual magnitudes. Coefficients
are returned in descending powers of the original X coordinate, compatible with
`polyval(p,X)`. There is exactly one output: a 1-by-(n+1) row vector, with a
scalar canonical result for n=0. Introspection reports nargin=3 and nargout=1.

X and Y must be nonempty numeric/logical row or column vectors of equal length;
their orientations may differ. X must be real and finite. Y may be real or
complex, with finite components. n must be a real finite nonnegative integer
scalar of class double and satisfy `n < numel(X)`. Scalar X/Y are accepted for
n=0; a degree-zero fit is the sample mean of Y. Inputs are not changed. Sample
order is retained, and X need not be sorted. Repeated X values are ordinary
repeated observations, provided the design has sufficient numerical rank (for
example, degree one still needs two distinct locations).

Examples: `polyfit([0,1,2],[1,4,9],2)` approximates `[1,2,1]`;
`polyfit(0:3,[1,2,2,4],1)` approximates `[0.9,0.9]`. Coefficients are not
rounded to exact integers or artificially zeroed. For noisy data, tests check
known coefficients and residual orthogonality, not exact interpolation.

The implementation divides X by its largest absolute value (one if all zero),
forms a descending Vandermonde, equilibrates each design column to unit 2-norm
and scales Y by its largest absolute real/imaginary component (one if all
zero). Pivoted Householder QR reuses LAPACK larfg/larf, applies reflectors to
the RHS without constructing Q, solves the triangular system and undoes the
permutation and scales. It does not form normal equations or center X.

All data arithmetic, norms, comparisons and solves use the selected number or
decimal backend. Only validated degree, dimensions and indices use JavaScript
numbers. The rank threshold on the column-equilibrated design is
`max(numel(X),n+1)*u`, where u is Number.EPSILON for number and
`10^(1-precision)` for decimal. Each largest remaining column-tail norm must
exceed that threshold. This heuristic is independent of precisionCompare; it is
not an SVD rank certificate or a condition-number estimate.

Rank-deficient or insufficiently resolved designs raise an explicit error,
instead of issuing a warning and returning an arbitrary lower-degree or
minimum-norm fit. A number session can reject coordinates that remain distinct
and resolvable in a sufficiently precise decimal session. Scaling helps avoid
raw Vandermonde-power overflow, but close large-offset nodes, high degrees,
extreme scaling and restoration of raw coefficients remain ill-conditioned.
Nonfinite intermediate norms, solved coefficients or coefficient-restoration
steps raise a numerical-range error; underflow and rounding retain backend
limits. Even some mathematically representable raw coefficients can fail due to
intermediate range limits. Decimal precision does not certify that many correct
coefficient digits or accurate extrapolation.

This subset rejects empty or matrix/N-D observations, complex X, nonfinite
samples, invalid or logical/vector degree masks, n>=numel(X), extra inputs,
weights, normalization flags and multiple outputs (including S and mu). It
provides no covariance, confidence intervals, residual statistics, automatic
degree selection or rank-deficient fallback. The broader
[MATLAB](https://www.mathworks.com/help/matlab/ref/polyfit.html) and
[Octave](https://docs.octave.org/latest/Polynomial-Interpolation.html) APIs
contain additional forms; the rules here define this package's subset.

The numerical fit is indivisible. Argument evaluation uses the retained
execution path: arguments execute once in order across waits, and cancellation
during an argument wait leaves the pending coefficient destination unchanged.
Rank/validation failures likewise skip its assignment; already completed
argument effects are not rolled back.

## Linear interpolation (explicit-coordinate vector subset)

Supported forms return one output. Built-in introspection reports
`nargin("interp1") == -5` (bounded overloads) and `nargout("interp1") == 1`:

- `interp1(X,V,Xq)`
- `interp1(X,V,Xq,'linear')`
- `interp1(X,V,Xq,'linear','extrap')`
- `interp1(X,V,Xq,'linear',fill)`

X and V are numeric/logical row or column vectors with the same length, at
least two. Their orientations may differ. X must be finite, real and strictly
increasing or decreasing. Descending inputs are handled using private reversed
lists; caller arrays are not changed. Duplicate or unordered coordinates are
rejected. V may be real or complex, but all components must be finite.

Xq is a real numeric/logical scalar or array of any native shape, including N-D
and empty arrays. Output has the same shape; scalar queries return a scalar.
NaN queries always return NaN, independently of fill/extrapolation. Infinite or
complex queries are rejected. Arguments are validated even for empty Xq.

For a query inside a segment, the result is the weighted sum
`(1-t)*V(k)+t*V(k+1)` with `t=(Xq-X(k))/(X(k+1)-X(k))`. Exact stored knots
return copies of their samples. Binary search and exact backend comparisons
choose segments, independently of display/comparison rounding. Coordinates,
samples, weights and results remain in the selected number or decimal backend;
only indices use JavaScript numbers. This preserves decimal coordinate
distinctions below binary64 resolution, subject to configured arithmetic
precision.

Outside the closed X interval, the default is NaN. A numeric scalar fill
(real/complex, including NaN/Inf) replaces outside queries only. With 'extrap',
the first/last segment extends linearly. Weighted interpolation avoids forming
a potentially overflowing sample difference; an overflowing finite coordinate
span is retried with halved coordinates. Extreme extrapolation, underflow and
rounding remain backend limits; no universal accuracy bound is promised.

Examples: `interp1([0,1,3],[0,2,6],[0,0.5,2,3])` gives `[0,1,4,6]`;
`interp1([0,1],[2,4],[-1,2],'linear','extrap')` gives `[0,6]`.

This milestone rejects implicit-X forms, matrix/N-D sample values, singleton
sample sets, repeated-node discontinuities, nearest/spline/pchip and other
methods, '*linear', continuity flags and piecewise-polynomial outputs. Method
and extrapolation strings are case-sensitive. The default NaN is the package's
MATLAB-like missing result; it does not introduce Octave's separate NA value.
The
[Octave reference](https://docs.octave.org/latest/One_002ddimensional-Interpolation.html)
describes a broader API; these explicit subset rules take precedence.

Interpolation is an indivisible numerical kernel. Its ordinary arguments use
the existing retained execution path, run once in order across host waits, and
cancellation during an argument wait leaves a pending destination unchanged.
Completed argument effects are not rolled back.

## Verification and reference scope

`EducationalMath.spec.ts` checks both backends, known coefficients and panel
areas, complex values, N-D/empty shapes, decimal observations below binary64
resolution, argument order and cancellation. `educational-math-cycle.m` checks
the public language against the installed tarball in Node/browser Workers and
application/Markdown adapters. The selected Horner, trapezoidal and Romberg
application examples are also executed unchanged in all three locales.

`Interpolation.spec.ts` checks both backends, decimal-only distinctions, shape
and boundary rules, finite extreme coordinates, exact-knot copying,
non-mutation, rejection domains and retained argument order. The educational
fixture also includes interpolation for installed-package consumers; the shared
educational suite checks cancellation during an interpolation argument.

`PolynomialFitting.spec.ts` covers exact and noisy least squares, residual
orthogonality, descending coefficient/permutation recovery, repeats, complex
observations, both backends, decimal-only distinctions, extreme scales, rank
errors, input preservation and retained arguments. The shared educational suite
checks fit-argument cancellation; the installed educational fixture includes
real/complex fitting and waits.

The polynomial/integration contracts were checked against the primary
references for
[polyval](https://www.mathworks.com/help/matlab/ref/polyval.html),
[polyder](https://www.mathworks.com/help/matlab/ref/polyder.html),
[conv](https://www.mathworks.com/help/matlab/ref/conv.html),
[trapz](https://www.mathworks.com/help/matlab/ref/trapz.html), and
[cumtrapz](https://www.mathworks.com/help/matlab/ref/cumtrapz.html). Documented
subsets, empty behavior and dimension restrictions above take precedence over
any inference of full compatibility. Algorithms are independently implemented
from Horner, discrete convolution and trapezoidal formulas.
