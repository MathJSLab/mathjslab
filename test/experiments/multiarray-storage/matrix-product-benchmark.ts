import { MultiArrayStorage } from '../../../src/MultiArrayStorage';
import type { MatrixRef } from '../../../src/ArrayReference';
import { BLAS } from '../../../src/BLAS';
import { Complex, type ComplexType } from '../../../src/Complex';
import { LinearAlgebra } from '../../../src/LinearAlgebra';
import { MultiArray } from '../../../src/MultiArray';
import { RuntimeValueCodec } from '../../../src/RuntimeValueCodec';
import { summarize } from '../../../script/benchmark/statistics.mjs';
import { withBackend } from './experiment';

// Direct canonical BLAS versus canonical engine dispatch, including construction
// and setType. Both paths use the same layout; this is not a layout benchmark.
const cases = [
    { id: 'number.small', backend: 'number', precision: 15, m: 2, k: 2, n: 2, threshold: Infinity },
    { id: 'number.rectangular', backend: 'number', precision: 15, m: 7, k: 13, n: 3, threshold: Infinity },
    { id: 'number.simple', backend: 'number', precision: 15, m: 32, k: 32, n: 32, threshold: Infinity },
    { id: 'number.blocked', backend: 'number', precision: 15, m: 48, k: 48, n: 48, threshold: 0 },
    { id: 'decimal34.simple', backend: 'decimal', precision: 34, m: 16, k: 16, n: 16, threshold: Infinity },
    { id: 'decimal34.blocked', backend: 'decimal', precision: 34, m: 16, k: 16, n: 16, threshold: 0 },
    { id: 'decimal336.simple', backend: 'decimal', precision: 336, m: 12, k: 12, n: 12, threshold: Infinity },
    { id: 'decimal336.blocked', backend: 'decimal', precision: 336, m: 12, k: 12, n: 12, threshold: 0 },
] as const;

const directProduct = (left: MultiArray, right: MultiArray): MultiArray => {
    const result = new MultiArray([left.dimension[0], right.dimension[1]]);
    BLAS.gemm(
        Complex.one(),
        MultiArrayStorage.matrix(left) as MatrixRef<ComplexType>,
        MultiArrayStorage.matrix(right) as MatrixRef<ComplexType>,
        Complex.zero(),
        MultiArrayStorage.matrix(result) as MatrixRef<ComplexType>,
    );
    MultiArray.setType(result);
    return result;
};
const signature = (value: MultiArray): string =>
    JSON.stringify(RuntimeValueCodec.encode(value), (_key, item) => (ArrayBuffer.isView(item) ? Array.from(new Uint8Array(item.buffer, item.byteOffset, item.byteLength)) : item));

export async function benchmarkMatrixProduct(round = 0, filter?: string): Promise<unknown[]> {
    const selected = cases.filter((item) => !filter || item.id === filter);
    if (!selected.length) throw new Error('No benchmark cases selected.');
    const originalBLAS = { ...BLAS.settings };
    const results: unknown[] = [];
    let sink: MultiArray | undefined;
    try {
        for (let index = 0; index < selected.length; index++) {
            const item = selected[(index + round) % selected.length];
            await withBackend(item.backend, item.precision, () => {
                BLAS.set({ blockThreshold: item.threshold, blockSize: 8 });
                const digits = '123456789012345678901234567890'.repeat(10);
                const component = (whole: number, denominator: number): number | string => (item.precision > 34 ? `${whole}.${digits}` : whole / denominator);
                const left = new MultiArray([item.m, item.k], (r, c) => Complex.create(component(r - c, 7), component(r + c, 11)));
                const right = new MultiArray([item.k, item.n], (r, c) => Complex.create(component(r + c, 13), component(r - c, 17)));
                const products = [directProduct, LinearAlgebra.mul];
                const expected = signature(directProduct(left, right));
                if (signature(LinearAlgebra.mul(left, right)) !== expected) throw new Error(`Product mismatch in ${item.id}.`);
                const run = (kind: number, iterations: number): number => {
                    const started = performance.now();
                    for (let i = 0; i < iterations; i++) sink = products[kind](left, right);
                    return performance.now() - started;
                };
                let iterations = 1;
                // Same iteration count for both candidates; calibrate both paths.
                while (Math.min(run(0, iterations), run(1, iterations)) < 10 && iterations < 512) iterations *= 2;
                for (let warmup = 0; warmup < 3; warmup++) {
                    run(0, iterations);
                    run(1, iterations);
                }
                const samples: number[][] = [[], []];
                for (let sample = 0; sample < 9; sample++) {
                    for (let order = 0; order < 2; order++) {
                        const kind = (sample + order + round) % 2;
                        samples[kind].push(run(kind, iterations) / iterations);
                    }
                }
                const direct = summarize(samples[0]);
                const engine = summarize(samples[1]);
                results.push({
                    id: item.id,
                    round,
                    precision: item.precision,
                    dimensions: [item.m, item.k, item.n],
                    blockSize: 8,
                    iterations,
                    direct,
                    engine,
                    ratio: engine.median / direct.median,
                    noisy: direct.mad / direct.median > 0.1 || engine.mad / engine.median > 0.1,
                    samplesMs: samples,
                });
            });
        }
        if (!sink) throw new Error('No product consumed.');
        return results;
    } finally {
        sink = undefined;
        BLAS.set(originalBLAS);
    }
}
