# Numeric Array Model

MathJSLab numeric behavior is built on two related abstractions: complex
numbers and multidimensional arrays.

## Complex Values

The `Complex` facade delegates to the configured backend. The number backend
uses JavaScript numbers, while the decimal backend uses arbitrary-precision
decimal values where supported.

Code that accepts complex values should use the facade operations instead of
direct arithmetic. This keeps real, imaginary, logical, precision, comparison,
and formatting behavior consistent across backends.

## MultiArray Storage

`MultiArray` owns one generic JavaScript `Array` in column-major order. Its
shape is stored in `dimension`; the first dimension varies fastest. For
zero-based subscripts, the position is `i1 + d1*i2 + d1*d2*i3 + ...`. Pages
follow consecutively in the same array. There is no retained row layout.

Important contracts:

- public indexing follows MATLAB-style one-based semantics where applicable;
- internal loops usually use zero-based indices;
- linear indexing is column-major;
- scalar expansion and broadcasting must be explicit in the helper being used;
- assignment may mutate the target array in place;
- cell arrays and structures use the same outer container but different element
  contracts.

`array` is a public writable data property. Assigning an array adopts its
identity; direct slot/length changes do not synchronize shape or type.
`array[L]` addresses a linear slot, replacing the former `array[row][column]`
contract. Copying slots and copying mutable payloads remain separate
operations. Ordinary arrays preserve both numeric backends and heterogeneous
values; no universal conversion to binary floating point is performed.

For regular values, `array.length` equals the shape product. Characterized
exceptions remain, including `fromFlatArray` allocating slots when a higher
dimension is empty and direct public mutations that do not update the shape.
Linear access and `linearLength` use the backing array's positions and length;
they do not infer an allocation from the dimensions. There is no alternate
physical page width or hidden second addressing regime.

`irregularRowLengths` remains weakly keyed by the backing array. It records
presentation row extents for short or sparse rows, empty cases, construction,
`appendRow`, copying, visitation and the codec. These extents do not change
page offsets or reconstruct another physical width. Replacing the array changes
its identity; copying positions and preserving row extents are separate
operations.

Row-oriented imports reject with `RangeError` when the first dimension is
positive and an observed row width exceeds `dimension[1]`, independently of
rank or trailing singleton dimensions. Both length observations and visited
column positions are checked against the live dimensions. This includes
extensions observed during import; earlier writes and copy/getter effects are
not rolled back. The constructor retains its captured iteration length and
payload copies; internal row imports retain dynamic length observations, a
descriptor captured per row, and shared payloads. Other characterized irregular
behaviors remain unchanged. Acceptance of nonnumeric observed lengths (`NaN`,
`undefined` and a nonnumeric string) is characterized separately and remains an
undecided host API policy, not a claim of MATLAB compatibility. States that
required an alternate hidden page width have been retired; their historical
evidence is recorded below rather than recreated by production code. A single
ordinary Array also imposes a total length limit of `2^32 - 1`.

`Parse` represents matrix and cell expression literals with `ARRAY_LITERAL`
syntax nodes: `elements` contains expressions in source order, `rowEnds`
contains cumulative row boundaries, and `isCell` distinguishes cells. This
syntax has no numeric storage or array dimensions. Evaluation expands each
expression once and concatenates regular column-major values, preserving
overloads, comma-separated lists, and resumable execution. Assignment target
lists and the existing public row-construction helpers retain their previous
contracts. Syntax nodes do not enter the runtime value codec.

`rawMap` retains presentation visitation order (page, row, column) and a
zero-based column index. Its third argument is a `VectorRef` to the row, with
`data`, `offset`, `length` and `increment`; it is not a row Array. Other
callback coordinates and reduction conventions retain their characterized
meanings.

## BLAS and LAPACK Boundaries

Raw numeric routines use `MatrixRef<ComplexType>` and `VectorRef<ComplexType>`
descriptors over the canonical array. Matrix entry `(i,j)` is
`data[offset + i + j*leadingDimension]`; a vector entry is
`data[offset + i*increment]`. Submatrices retain the parent's leading
dimension. These descriptors borrow storage without packing or transposition.
They do not follow a later replacement of the owner's array, and do not
establish a native memory ABI or physical contiguity of the referenced objects.

Multidimensional factories and page permutations use `MultiArray`. Compact
algorithm-owned work vectors may remain ordinary arrays. Tests verify numeric
results and the shape contract because many regressions in linear algebra code
are shape regressions rather than arithmetic regressions.

When a routine intentionally mutates input storage, the JSDoc and tests should
say so. When a routine copies input before factorization or solving, tests
should protect that non-mutation contract.

## Runtime Transport

`RuntimeValueCodec` version 1 retains its external presentation-row sequence,
including the existing packed-number and lossless-decimal decisions. Encoding
and decoding traverse canonical storage directly in that wire order. The wire
sequence is not the new internal linear sequence. Raw `JSON.stringify` of a
`MultiArray` exposes its new enumerable linear `array` property; it is separate
from the versioned runtime transport contract.

The version, fields, wire order and precision decisions remain unchanged for
supported values. Retiring states that require hidden page widths narrows that
legacy domain; it does not revise the codec or correct independent historical
numerical or language divergences.

## Retired Page-Pitch Evidence

The retired mechanism associated a backing Array with a physical page width
different from `dimension[1]`. Its test-only producer was
`test/helpers/LegacyRowImport.ts`; it was not an independent historical oracle
or a supported package export. Production copies and maps could propagate an
existing tag, while adoption of the same Array inherited its tag by identity.
The supported entry points and codec v1 neither exported nor serialized this
metadata. Removing it retires those states rather than changing the codec to
reinterpret them.

The migration classifications are: A, an active contract; B, a regression that
can be reproduced without pitch; C, an input whose public rejection is already
approved; D, a state whose interpretation required the retired pitch; and E, an
independent historical divergence. D evidence is recorded here instead of
requiring production to fabricate it. A/B/E tests remain executable, and C
tests exercise public `RangeError` paths; rejection is not a correction of the
old state's mathematical result.

The following IDs identify former cases in
`src/MultiArrayPageWidthCharacterization.spec.ts`, each parameterized over
`number` and `decimal`. `H` is an absent indexed property; `U` is present
`undefined`. `p` is the old offset of the next page, `a` is backing-array
length, `l` is logical length, and `wire` is the codec's presentation sequence.
Unless a divergence is explicitly stated, these normal characterization cases
passed their historical assertions; there was no separate failing result to
correct. All D cases needed a physical width not described by their public
dimensions.

### Page-width specimen cases

These were the individual `retains the legacy page pitch for $name` cases. Rows
not carrying an excess have the consecutive numeric payloads shown or implied
below. Their original rejection counterparts remain under
`Approved RangeError rejection at row-import boundaries` (category C).

| ID and former parameter                           | Relevant input                                                      | Historical expected and observed result                                                                                    |
| ------------------------------------------------- | ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| PW-D01, first row in 3-D                          | `[2,1,2]`; rows `[[1,99],[2],[3],[4]]`                              | `a=8, p=4, l=4`; linear `[1,2,3,4]`; wire `[1,99,2,3,4]`.                                                                  |
| PW-D02, last row in 4-D                           | `[2,1,1,2]`; rows `[[1],[2],[3],[4,99]]`                            | `a=8, p=4, l=4`; linear `[1,2,3,4]`; wire `[1,2,3,4,99]`.                                                                  |
| PW-D03, middle row in 5-D                         | `[1,2,2,1,2]`; rows `[[1,5],[2,6],[3,7,99],[4,8]]`                  | `a=12, p=3, l=8`; linear `[1,5,2,6,3,7,4,8]`; wire `[1,5,2,6,3,7,99,4,8]`.                                                 |
| PW-D04, last row in 6-D                           | `[1,1,2,1,1,2]`; rows `[[1],[2],[3],[4,99]]`                        | `a=8, p=2, l=4`; linear `[1,2,3,4]`; wire `[1,2,3,4,99]`.                                                                  |
| PW-D05, normalized N-D rank                       | `[2,1,2,1,1]`, normalized to `[2,1,2]`; rows `[[1],[2,99],[3],[4]]` | `a=8, p=4, l=4`; linear `[1,2,3,4]`; wire `[1,2,99,3,4]`.                                                                  |
| PW-D06, zero second dimension                     | `[2,0,2]`; rows `[[99],[],[],[]]`                                   | `a=4, p=2, l=0`; linear `[]`; wire `[99]`.                                                                                 |
| PW-D07, empty higher dimension with supplied rows | `[2,1,0]`; four supplied rows `[[1,99],[2],[3],[4]]`                | `a=8, p=4, l=4`; linear `[1,2,3,4]`; wire `[1,99,2,3,4]`.                                                                  |
| PW-D08, sparse overwide extent                    | `[2,1,2]`; rows `[[1,H],[2],[3],[4]]`                               | `a=8, p=4, l=4`; keys `0,1,4,5`; linear and wire `[1,2,3,4]`. The hole widened the physical page without becoming a value. |
| PW-D09, heterogeneous cell input                  | Cell `[2,1,2]`; rows `[[1,'overflow'],[2],[3],[4]]`                 | `a=8, p=4, l=4`; linear `[1,2,3,4]`; wire `[1,'overflow',2,3,4]`.                                                          |

### Other page-pitch cases

| ID and former test                                                                                     | Relevant input                                                                                                                       | Historical expected and observed result                                                                                                                                                                                                                           | Related active evidence                                                                                                                                                                              |
| ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PW-D10, `stores legacy explicit undefined beyond the N-D width and lets the codec reject it`           | `[2,1,2]`; `[[1,U],[2],[3],[4]]`                                                                                                     | `a=8, p=4, l=4`; slot 2 existed with `undefined`; encoding raised `Unsupported runtime value: [object Undefined]`.                                                                                                                                                | The excess input is rejected (C). `keeps valid sparse slots distinct from explicit undefined` retains the independent codec error on in-range input (A).                                             |
| PW-D11, `retains legacy overwide internal rows without copying payloads`                               | `[2,1,2]`; shared rows `[[1,9],[2],[3],[4]]`                                                                                         | `a=8, p=4`; stored payload identity was shared; wire `[1,9,2,3,4]`.                                                                                                                                                                                               | In-range internal imports still borrow payloads and do not call their copy protocol (A); overwidth is rejected (C).                                                                                  |
| PW-D12, `records the existing reinterpretation after replacing the backing Array with identical slots` | `[2,1,2]`; backing `[1,2,9,H,3,4,H,H]`, then `array = array.slice()`                                                                 | Before: `l=4, p=4`, logical index 2 was `3`, wire `[1,9,2,3,4]`. After: same slots and payload identities, but both weak tags were absent; `l=8, p=2`, index 2 was `9`, wire `[1,2,9,3,4]`. A previously borrowed descriptor retained the old Array and offset 4. | Canonical positional `slice()` and borrowed-reference identity remain tested (A). The independent row-extents-only wire-order divergence remains an expected failure through MC-D01 (B/E).           |
| PW-D13a, `records legacy copy effects when the later row becomes overwide`                             | `[2,1,2]`; copying `1` extended the later row from `[3]` to `[3,9]`; remaining rows `[4],[5]`                                        | Copy sequence and wire `[1,3,9,4,5]`; the later row's import installed the larger pitch.                                                                                                                                                                          | The observed later extension now has a normal rejection test (C). The `self` and `earlier` parameters did not install pitch and retain independent executable evidence (B/E).                        |
| PW-D14a, `records the legacy trailing-singleton import and copy observations with two rows`            | Seed `[2,1,2]`, rows `[[1,9],[2]]`, then public dimensions `[2,1,1,1]`                                                               | Backing `[1,2,9,H]`; row extents `[2,1]`; `l=2, p=4`; linear `[1,2]`; source, copy and identity-rawMap wire `[1,9,2]`. Copies normalized dimensions to `[2,1]`.                                                                                                   | Rank-independent rejection and preservation of explicit trailing singleton dimensions are active (C/A).                                                                                              |
| PW-D14b, same test, `four rows`                                                                        | Same seed and public dimensions; rows `[[1,9],[2],[3],[4]]`                                                                          | Backing `[1,2,9,H,3,4,H,H]`; offsets `[0,1,4,5]`; `l=4, p=4`; source extents `[2,1,1,1]`, wire `[1,9,2,3,4]`. Copy/rawMap normalized to `[2,1]`, extended interpreted extents to `[3,3,1,1]`, and produced wire `[1,9,3,2,4,3,4]`.                                | The duplicated copy wire was a recorded divergence, not repaired arithmetic. Current copies/maps are tested with supported canonical inputs (A).                                                     |
| PW-D15, `records the legacy pitch when a constructor copy adds trailing singleton dimensions`          | Retained shape `[2,1]`; first copy appended `[1,1]`; following rows `[2,9],[3],[4]`                                                  | Final dimensions `[2,1,1,1]`; backing `[1,2,H,9,3,4,H,H]`; `l=4, p=4`; wire `[1,2,9,3,4]`.                                                                                                                                                                        | `rejects excess width after an earlier effect adds trailing singleton dimensions` preserves the first write and mutation before rejection (C).                                                       |
| PW-D16, `records the legacy shared-payload pitch when a getter adds trailing singleton dimensions`     | Same geometry and following rows as PW-D15; first indexed getter appended the singleton dimensions                                   | Same backing and wire as PW-D15; the first payload remained shared by identity.                                                                                                                                                                                   | The corresponding `assignRows` rejection preserves its getter effect and earlier shared write (C).                                                                                                   |
| PW-D17a / PW-D17b, `records the legacy object-pitch storage (copyPayloads=true / false)`               | `[2,1,2]`; first row's initial length object converted to `2`, while captured/final length was `1`; rows contained `[1],[2],[3],[4]` | Backing `[1,2,H,H,3,4,H,H]`; `a=8, p=4, l=8`; linear `[1,2,3,4,U,U,U,U]`; wire `[1,2,3,4]`. The width object remained subject to later descriptor coercions.                                                                                                      | `does not reinterpret an initial width object as a later physical pitch` tests each public importer with first conversion `1`: one conversion, canonical backing `[1,2,3,4]`, `l=4, p=2`, same wire. |

The old ordinary 2-D overwidth fixtures and common-constructor normalization
control did not require a page tag. Their slot/row-extent/wire observations
remain reproducible through supported row helpers and public dimension mutation
(A), separately from public import rejection (C). First-dimension-zero controls
also remain executable (A), including their characterized named `NaN` slot and
duplicate wire values. These are not retired merely because they formerly
appeared beside D fixtures.

### Construction and linear-storage cases

These IDs identify former cases in
`src/MultiArrayConstructionCharacterization.spec.ts` (MC) and
`src/MultiArrayLinearStorage.spec.ts` (ML). Each ran under both numeric
backends. The original pitch-dependent inputs remain retired (D). The MC-D01
and MC-D03 divergences are also reproducible without pitch and retain their
expected-failure tests with supported fixtures (B/E); only MC-D02's
expected-failure definition is retired. None of these classifications claims a
corrected `pagetranspose`, concatenation or codec algorithm.

| ID and former test                                                                             | Relevant input                                                                                  | Historical expected result                                                                                             | Historical observed result and disposition                                                                                                                                                                                                                                                                                        |
| ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| MC-D00a / MC-D00b, `distinguishes row structures A/B in the historical external sequence`      | `[2,1,2]`; A `[[1,2],[3],[4],[5]]`, B `[[1],[3,2],[4],[5]]`                                     | A wire `[1,2,3,4,5]`; B wire `[1,3,2,4,5]`.                                                                            | Both expectations passed. D states are retired; current C tests reject the first excess row of A and second excess row of B.                                                                                                                                                                                                      |
| MC-D01, `preserves the irregular external sequence after copying the same positions`           | A above, followed by `array = array.slice()`                                                    | Wire `[1,2,3,4,5]`.                                                                                                    | Wire `[1,3,2,4,5]`; metadata did not follow the new Array identity. The old physical fixture is retired (D), but the same wire-order divergence remains an active expected failure with a supported row-extents-only fixture (B/E). Its current observed wire is [1,2,4,5,3], with the historical expected [1,2,3,4,5] unchanged. |
| MC-D02, `preserves the historical direct pagetranspose result`                                 | A above                                                                                         | Result backing `[1,3,4,5]`.                                                                                            | Raw result backing `[1,3,2,U]`, failing the numeric expectation. The expected-failure case is retired (D); page transpose remains tested on supported inputs (A).                                                                                                                                                                 |
| MC-D03, `rejects the irregular evaluated page at the historical concatenation boundary`        | A above, passed to `MultiArray.evaluate`                                                        | Error containing `evaluate: dimension mismatch`.                                                                       | `TypeError` while reading `type` from `undefined`. The old physical fixture is retired (D), but supported short N-D rows reproduce the same error; the historical mismatch expectation remains an active expected failure (B/E). Public overwidth rejection is tested independently (C).                                          |
| MC-D04, `preserves native row-map copy effects: later`                                         | `[2,2,2]`; initial rows `[[1,2],[3,4],[5,6],[7,8]]`; copying `1` appended `9` to the second row | Wire `[1,2,3,4,9,5,6,7,8]`; recorded copy events `copy:1` through `copy:8`.                                            | Expectations passed with the larger pitch. The current C test `rejects a later row extended by copy while retaining the preceding copy effects` throws at the second row, retaining events `copy:1`, `copy:2` and that row's length 3. The five other native-map parameters remain active (A).                                    |
| ML-D01, `preserves legacy overwide rows across N-D page boundaries without overwriting values` | A above                                                                                         | Wire `[1,2,3,4,5]`; linear/toFlat `[1,3,4,5]`; flatten `[1,3,4,5,2,U,U,U]`; `l=4, p=4`.                                | Expectations passed. `setLinear(2,40)` produced wire `[1,2,3,40,5]`; `fromFlatArray([10,20,30,40])` retained the excess `2`, producing `[10,2,20,30,40]`. This physical regime is retired (D); the same public input is rejected (C).                                                                                             |
| ML-D02, `preserves legacy heterogeneous cell wire values in overwide N-D rows`                 | Cell `[2,1,2]`; `[[1,'overflow'],[2],[3],[4]]`                                                  | Nonpacked `values` sequence `[1,'overflow',2,3,4]`.                                                                    | Expectation passed. The D state is retired; current cell overwidth rejection is C and supported heterogeneous cells retain their codec tests (A).                                                                                                                                                                                 |
| ML-D03, `retains legacy importer copy effects that extend a later N-D input row`               | `[2,1,2]`; copying the first `1` extended the later `[3]` row with `6`; remaining `[4],[5]`     | Wire `[1,3,6,4,5]`; first payload copied once.                                                                         | Expectation passed. Pitch was installed when the later row was imported. Current C tests retain the effect before rejecting that extension.                                                                                                                                                                                       |
| ML-D04a, `preserves legacy wider page pitches through higher dimensions [2,1,2]`               | Four rows `[[1,11],[2,12],[3,13],[4,14]]`                                                       | Wire `[1,11,2,12,3,13,4,14]`; logical first column `[1,2,3,4]`; copy/rawMap retained wire.                             | Expectations passed. D state retired; the same shape and rows now exercise C rejection.                                                                                                                                                                                                                                           |
| ML-D04b, same test, `[2,1,1,2]`                                                                | Same four rows as ML-D04a                                                                       | Same wire, logical values and copy/rawMap observations as ML-D04a.                                                     | Expectations passed. D state retired; corresponding higher-rank C test remains.                                                                                                                                                                                                                                                   |
| ML-D04c, same test, `[2,1,2,1,2]`                                                              | Eight rows `[r+1,r+11]`, `r=0..7`                                                               | Wire `[1,11,2,12,3,13,4,14,5,15,6,16,7,17,8,18]`; logical first column `[1,2,3,4,5,6,7,8]`; copy/rawMap retained wire. | Expectations passed. D state retired; corresponding higher-rank C test remains.                                                                                                                                                                                                                                                   |

The construction suite originally had six `it.failing` definitions, or twelve
backend cases. Its final five definitions (ten backend cases) preserve MC-D01
and MC-D03 through pitch-free reproductions (B/E), plus the three other
independent divergences (E):
`does not include an appended current-row slot outside the captured native-map interval`,
`preserves the minimal one-column current-row extension fixture`, and
`retains the historical sequence of row-length reads for instrumented inputs`.
For the width-two self-extension, expected wire `[1,2,3,4,5,6,7,8]` still
diverges from `[1,2,5,3,4,5,6,7,8]`; for the minimal one-column extension,
expected `[1,3,4,5]` still diverges from `[1,4,3,4,5]`. These and the
self/earlier page-width evidence are retained without recreating the retired
addressing regime. The decoder's historical excess-value loss remains
reproducible from a literal version-1 wire fixture containing `[1,2,3,4,5]`,
which decodes and reencodes as `[1,2,3,4]` (B); it has not been repaired or
converted into successful mathematical behavior.

In the restored `shallow storage copy with independent row extents` fixture,
public row helpers create `[1,4,2,5,3]` with dimensions `[2,2]` and extents
`[3,2]`. Copying the same positions with `slice()` still changes wire
`[1,2,3,4,5]` to `[1,2,4,5,3]`. The historical five-value expectation is
unchanged. In `evaluation of supported short N-D rows`, dimensions `[2,2,2]`
and rows `[[1,2],[3],[4,5],[6]]` reproduce the historical `TypeError` instead
of `evaluate: dimension mismatch`; a 2-D short-row control reaches the expected
concatenation error. These are preserved divergences, not new codec contracts.

Observed wire vectors, exceptions and preparation run outside expected-failure
inversion, with normal characterization checks. The historical failing tests
compare those precomputed observations, so an incidental encoding or setup
exception cannot masquerade as the expected assertion failure.

### Fixture call-site disposition

The recoverable pre-retirement sources contained nineteen textual calls to
`legacyRowFixture`: eleven in PW, four in MC and four in ML. They are call
sites, not counts of executed tests: one call served several parameters or
several callers of a shared fixture. The locations below refer to those
pre-retirement files. No executable call or helper remains in the resulting
three specs; no second implementation of the retired storage was substituted.

| Call   | Former source location | Categories and destination                                                                                                                                       |
| ------ | ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| LRI-01 | PW:123                 | D: PW-D01–09 historical states; C: their existing public-rejection parameters.                                                                                   |
| LRI-02 | PW:139                 | D: PW-D10 physical state; A: in-range explicit-undefined codec behavior; C: public excess-width rejection.                                                       |
| LRI-03 | PW:151                 | D: PW-D11 overwide storage; A: shared payloads/cells on in-range imports; C: excess-width rejection.                                                             |
| LRI-04 | PW:158                 | D: PW-D12 old physical state; A: canonical positional copy and borrowed descriptors; B/E: row-extents-only wire loss, restored MC-D01.                           |
| LRI-05 | PW:179                 | D/C: `later`, PW-D13a; B/E: `self` and `earlier`, now `preserves the existing row-extent interpretation after a captured %s extension`, same wire `[1,4,3,4,5]`. |
| LRI-06 | PW:191                 | A: both ordinary/trailing-singleton 2-D observations preserved with public row helpers and dimension/storage mutation; C: original row imports still reject.     |
| LRI-07 | PW:1270                | D: PW-D14a/b; A: canonical copies/raw maps, identity, row extents and offsets retain executable coverage.                                                        |
| LRI-08 | PW:1319                | D: PW-D15; C: constructor rejection after the same prior copy/geometry effects.                                                                                  |
| LRI-09 | PW:1348                | D: PW-D16; C: `assignRows` rejection after the same prior getter/shared-write effects.                                                                           |
| LRI-10 | PW:1380                | D: PW-D17a/b; A: both public importers' single-coercion canonical-storage observations.                                                                          |
| LRI-11 | PW:1397                | A: `retains constructor normalization and independent public row extents`, same slots/wire without pitch; C: original overwide constructor input rejects.        |
| LRI-12 | MC:14                  | D/C: original pitch-only inputs MC-D00a/b and MC-D01–03; B/E: restored MC-D01/03 divergences with pitch-free fixtures; B: decoder literal v1 wire.               |
| LRI-13 | MC:89                  | D/C: MC-D04 `later`; A: `earlier`, `delete`, `replace`, `hole` and `getter` retain native-map comparison tests.                                                  |
| LRI-14 | MC:141                 | E: width-two current-row extension retains its original failing expectation, using captured rows and explicit final row extents without pitch.                   |
| LRI-15 | MC:152                 | E: minimal current-row extension retains its original failing expectation with a pitch-free fixture.                                                             |
| LRI-16 | ML:95                  | D: ML-D01; C: `rejects overwide N-D rows at the %s boundary`, for constructor and `assignRows`.                                                                  |
| LRI-17 | ML:128                 | D: ML-D02; C: heterogeneous cell excess-width rejection; A: supported heterogeneous-cell wire tests.                                                             |
| LRI-18 | ML:146                 | D: ML-D03; C: `rejects a later N-D input row extended by an earlier copy`.                                                                                       |
| LRI-19 | ML:169                 | D: ML-D04a/b/c; C: the same three higher-dimensional shapes reject excess width.                                                                                 |
