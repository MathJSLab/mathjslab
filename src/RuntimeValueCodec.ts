import { RuntimeValue } from './RuntimeValue';
import { CharString } from './CharString';
import { Complex, type ComplexType } from './Complex';
import { FunctionHandle } from './FunctionHandle';
import { MultiArray, type ElementType } from './MultiArray';
import { Structure, type StructureFieldValue } from './Structure';
import { MultiArrayStorage } from './MultiArrayStorage';

/** Wire format version for encoded runtime values. */
export const runtimeValueCodecVersion = 1 as const;

/** Transport-safe numeric, text, array and structure values; decimal parts retain textual precision. */
export type EncodedRuntimeValue =
    | { readonly type: 'complex'; readonly real: string; readonly imaginary: string; readonly numericType: number }
    | { readonly type: 'char'; readonly value: string; readonly quote: "'" | '"' }
    | {
          readonly type: 'array';
          readonly dimensions: readonly number[];
          readonly cell: boolean;
          readonly values?: readonly EncodedRuntimeValue[];
          readonly packed?: {
              readonly real: Float64Array;
              readonly imaginary: Float64Array;
              readonly numericType: Uint8Array;
          };
          readonly emptyStructureFields?: readonly string[];
      }
    | { readonly type: 'structure'; readonly fields: Readonly<Record<string, EncodedRuntimeValue>> };

/** Reports unsupported or cyclic values at the runtime transport boundary. */
export class RuntimeValueCodecError extends TypeError {
    public readonly code = 'MATHJSLAB_VALUE_NOT_SERIALIZABLE';

    public constructor(message: string) {
        super(message);
        this.name = 'RuntimeValueCodecError';
    }
}

const numericPart = (value: unknown): string => {
    if (typeof value === 'number' && Object.is(value, -0)) return '-0';
    if (value && typeof value === 'object' && typeof Reflect.get(value, 'valueOf') === 'function') return String(Reflect.apply(Reflect.get(value, 'valueOf'), value, []));
    return String(value);
};

const encodeValue = (value: ElementType, active: Set<object>): EncodedRuntimeValue => {
    if (Complex.isInstanceOf(value)) {
        const candidate = value as ComplexType & { re: unknown; im: unknown; type: number };
        return { type: 'complex', real: numericPart(candidate.re), imaginary: numericPart(candidate.im), numericType: candidate.type };
    }
    if (CharString.isInstanceOf(value)) return { type: 'char', value: value.str, quote: value.quote };
    if (FunctionHandle.isInstanceOf(value)) throw new RuntimeValueCodecError('Function handles cannot cross a runtime boundary.');
    if (Structure.isInstanceOf(value)) {
        if (active.has(value)) throw new RuntimeValueCodecError('Cyclic structures cannot cross a runtime boundary.');
        active.add(value);
        const fields = Object.fromEntries(Object.entries(value.field).map(([name, fieldValue]) => [name, encodeValue(fieldValue, active)]));
        active.delete(value);
        return { type: 'structure', fields };
    }
    if (MultiArray.isInstanceOf(value)) {
        if (active.has(value)) throw new RuntimeValueCodecError('Cyclic arrays cannot cross a runtime boundary.');
        active.add(value);
        const flat: ElementType[] = [];
        for (let r = 0, count = MultiArrayStorage.rowCount(value); r < count; r++) {
            const row = MultiArrayStorage.row(value, r);
            for (let c = 0; c < row.length; c++) {
                const index = row.offset + c * row.increment;
                if (index in value.array) flat.push(value.array[index]);
            }
        }
        // Pack only values whose textual numeric identity survives the Float64
        // round trip. Decimal arrays otherwise use the existing lossless variant.
        const numeric =
            !value.isCell &&
            flat.every((item) => {
                if (!Complex.isInstanceOf(item)) return false;
                return numericPart(item.re) === numericPart(Complex.realToNumber(item)) && numericPart(item.im) === numericPart(Complex.imagToNumber(item));
            });
        const packed = numeric
            ? {
                  real: Float64Array.from(flat as ComplexType[], (item) => Complex.realToNumber(item)),
                  imaginary: Float64Array.from(flat as ComplexType[], (item) => Complex.imagToNumber(item)),
                  numericType: Uint8Array.from(flat as Array<ComplexType & { type: number }>, (item) => item.type),
              }
            : undefined;
        const values = numeric ? undefined : flat.map((item) => encodeValue(item, active));
        active.delete(value);
        return {
            type: 'array',
            dimensions: value.dimension.slice(),
            cell: value.isCell,
            ...(packed ? { packed } : { values: values! }),
            ...(value.emptyStructureFields ? { emptyStructureFields: value.emptyStructureFields.slice() } : {}),
        };
    }
    throw new RuntimeValueCodecError(`Unsupported runtime value: ${Object.prototype.toString.call(value)}`);
};

const decodeValue = (value: EncodedRuntimeValue): ElementType => {
    switch (value.type) {
        case 'complex':
            return Complex.create(value.real, value.imaginary, value.numericType);
        case 'char':
            return new CharString(value.value, value.quote);
        case 'structure':
            return new Structure(Object.fromEntries(Object.entries(value.fields).map(([name, fieldValue]) => [name, decodeValue(fieldValue)])) as Record<string, StructureFieldValue>);
        case 'array': {
            let index = 0;
            const result = new MultiArray(
                value.dimensions.slice() as number[],
                () => {
                    if (value.packed) {
                        const decoded = Complex.create(value.packed.real[index]!, value.packed.imaginary[index]!, value.packed.numericType[index]!);
                        index++;
                        return RuntimeValue.copy(decoded);
                    }
                    return RuntimeValue.copy(decodeValue(value.values![index++]!));
                },
                value.cell,
            );
            // The old empty row-input branch assigned the input array's undefined
            // type; nonempty row input left the constructor tag unset as well.
            const physicalRows = (value.dimensions[0] ?? 0) * value.dimensions.slice(2).reduce((a, b) => a * b, 1);
            if (physicalRows === 0) Reflect.set(result, 'type', undefined);
            if (value.emptyStructureFields) result.emptyStructureFields = value.emptyStructureFields.slice();
            return result;
        }
    }
};

/**
 * Encode supported values without changing source storage. Numeric arrays use
 * transferable Float64 buffers only when textual numeric identity survives the
 * conversion; other decimal arrays retain string components. Decode uses the
 * receiving realm's configured numeric backend, not backend negotiation.
 */
export const RuntimeValueCodec = {
    encode: (value: ElementType): EncodedRuntimeValue => encodeValue(value, new Set()),
    decode: (value: EncodedRuntimeValue): ElementType => decodeValue(value),
    transferables: (value: EncodedRuntimeValue): ArrayBuffer[] => {
        const result: ArrayBuffer[] = [];
        const visit = (item: EncodedRuntimeValue): void => {
            if (item.type === 'array') {
                if (item.packed) result.push(item.packed.real.buffer as ArrayBuffer, item.packed.imaginary.buffer as ArrayBuffer, item.packed.numericType.buffer as ArrayBuffer);
                item.values?.forEach(visit);
            } else if (item.type === 'structure') Object.values(item.fields).forEach(visit);
        };
        visit(value);
        return result;
    },
};
