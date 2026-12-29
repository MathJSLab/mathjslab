/** Row-oriented test oracle/output only; production always uses canonical storage. */
export const presentationRows = <T>(value: { dimension: readonly number[]; array: T[] }): T[][] => {
    const [m, n] = value.dimension;
    const count = n ? Math.ceil(value.array.length / n) : m * value.dimension.slice(2).reduce((a, b) => a * b, 1);
    return Array.from({ length: count }, (_, r) => {
        const row = new Array<T>(n);
        for (let c = 0; c < n; c++) {
            const index = Math.floor(r / m) * m * n + c * m + (r % m);
            if (index in value.array) row[c] = value.array[index];
        }
        return row;
    });
};
