import type { ExpressionBoundaryValue, NodeArrayLiteral } from './AST';
import type { RuntimeDisplay, RuntimeEvaluationContext } from './RuntimeDisplay';
import { MultiArray, type ElementType } from './MultiArray';
import { CharString } from './CharString';

/** Requests shared by synchronous and retained literal evaluation. No storage facade. */
export type ArrayLiteralRequest =
    { readonly element: ExpressionBoundaryValue } | { readonly concatenation: 'horzcat' | 'vertcat'; readonly values: ElementType[]; readonly parent: NodeArrayLiteral };

/** Syntax contains expressions and row boundaries, never an irregular numeric array. */
export class ArrayLiteral {
    public static create(elements: ExpressionBoundaryValue[] = [], isCell = false): NodeArrayLiteral {
        const node: NodeArrayLiteral = { type: 'ARRAY_LITERAL', elements: elements.slice(), rowEnds: elements.length ? [elements.length] : [], isCell };
        for (const element of node.elements) element.parent = node;
        return node;
    }

    public static append(node: NodeArrayLiteral, elements: ExpressionBoundaryValue[]): NodeArrayLiteral {
        // Later empty separators are ignored, but an empty first row determines
        // the historical zero-width result when a nonempty row follows it.
        if (!elements.length) return node;
        if (!node.rowEnds.length) node.rowEnds.push(0);
        for (const element of elements) {
            element.parent = node;
            node.elements.push(element);
        }
        node.rowEnds.push(node.elements.length);
        return node;
    }

    /** Inspect unevaluated attribute entries in the former column traversal order. */
    public static columnElements(node: NodeArrayLiteral): (ExpressionBoundaryValue | undefined)[] {
        const ends = node.rowEnds[0] === 0 ? node.rowEnds.slice(1) : node.rowEnds;
        const starts = [0, ...ends.slice(0, -1)];
        const widths = ends.map((end, row) => end - starts[row]);
        const values: (ExpressionBoundaryValue | undefined)[] = [];
        const columns = widths.reduce((maximum, width) => Math.max(maximum, width), 0);
        for (let column = 0; column < columns; column++) for (let row = 0; row < ends.length; row++) values.push(column < widths[row] ? node.elements[starts[row] + column] : undefined);
        return values;
    }

    /** Materialize the final legacy empty-shape value, including nested literal entries. */
    private static materializeUnevaluated(node: NodeArrayLiteral): MultiArray {
        let result = MultiArray.emptyArray(node.isCell);
        let start = 0;
        for (const [index, end] of node.rowEnds.entries()) {
            const row = node.elements
                .slice(start, end)
                .map((element) => (element.type === 'ARRAY_LITERAL' ? ArrayLiteral.materializeUnevaluated(element as NodeArrayLiteral) : element)) as ElementType[];
            if (index === 0) {
                if (end > 0) result = MultiArray.firstRow(row, node.isCell);
            } else MultiArray.appendRow(result, row);
            start = end;
        }
        if ('omitOutput' in node) Reflect.set(result, 'omitOutput', node.omitOutput);
        return result;
    }

    public static *evaluateElements(node: NodeArrayLiteral): Generator<ArrayLiteralRequest, ElementType, ElementType[]> {
        if (!node.elements.length) return MultiArray.emptyArray(node.isCell);
        // Empty initial width historically returns stored entries without evaluation.
        if (node.rowEnds[0] === 0) return ArrayLiteral.materializeUnevaluated(node);
        const rows: MultiArray[] = [];
        const overloadedRows: ElementType[] = [];
        let start = 0;
        for (const end of node.rowEnds) {
            const values: ElementType[] = [];
            for (let i = start; i < end; i++) {
                const expanded = yield { element: node.elements[i] };
                for (const value of expanded) {
                    if (node.isCell && value) value.parent = node;
                    values.push(value);
                }
            }
            start = end;
            if (node.isCell) {
                const row = new MultiArray([1, values.length], undefined, true);
                row.array = values;
                rows.push(row);
                continue;
            }
            const overloaded = values.length > 1 ? (yield { concatenation: 'horzcat', values, parent: node })[0] : undefined;
            overloadedRows.push(overloaded);
            if (overloaded !== undefined) rows.push(MultiArray.scalarToMultiArray(overloaded));
            else if (values.length > 0 && values.every(CharString.isInstanceOf) && values.every(CharString.isChar))
                rows.push(MultiArray.scalarToMultiArray(CharString.fromCharacterScalars(values as CharString[], (values[0] as CharString).quote)));
            else if (values.length === 0) rows.push(new MultiArray([1, 0]));
            else rows.push(MultiArray.concatenate(1, 'evaluate', ...values.map(MultiArray.scalarToMultiArray)));
        }
        if (node.isCell) {
            const columns = rows[0]?.dimension[1] ?? 0;
            if (rows.some((row) => row.dimension[1] !== columns)) throw new EvalError('evaluate: dimension mismatch');
            const result = new MultiArray([rows.length, columns], undefined, true);
            for (let r = 0; r < rows.length; r++)
                for (let c = 0; c < columns; c++) {
                    const value = rows[r].array[c];
                    result.array[r + c * rows.length] = value;
                    if (value) value.parent = result;
                }
            return result;
        }
        let result: ElementType;
        if (rows.length === 1 && overloadedRows[0] !== undefined) result = overloadedRows[0];
        else {
            const overloaded = (yield { concatenation: 'vertcat', values: rows.map(MultiArray.MultiArrayToScalar), parent: node })[0];
            result = overloaded !== undefined ? overloaded : MultiArray.concatenate(0, 'evaluate', ...rows);
        }
        if (!MultiArray.isInstanceOf(result)) return result;
        result.isCell = node.isCell;
        MultiArray.setType(result);
        if (result.dimension.length === 2 && result.dimension[0] === 1 && result.dimension[1] === 1 && CharString.isInstanceOf(result.array[0])) return result.array[0];
        return result;
    }

    public static evaluate(node: NodeArrayLiteral, interpreter: RuntimeEvaluationContext, scope?: unknown): ElementType {
        const execution = ArrayLiteral.evaluateElements(node);
        let next = execution.next();
        while (!next.done) {
            if ('concatenation' in next.value) {
                const request = next.value;
                const value = interpreter.concatenateOverload?.(request.concatenation, request.values, request.parent);
                next = execution.next(value === undefined ? [] : [value as ElementType]);
            } else {
                interpreter.context.pushCommaListExpansion();
                let values: ElementType[];
                try {
                    values = interpreter.context.expandCommaSeparatedList(interpreter.Evaluator(next.value.element, scope)) as ElementType[];
                } finally {
                    interpreter.context.popCommaListExpansion();
                }
                next = execution.next(values);
            }
        }
        return next.value;
    }

    public static unparse(node: NodeArrayLiteral, display: RuntimeDisplay): string {
        if (!node.elements.length || node.rowEnds[0] === 0) return `${node.isCell ? '{ }' : '[ ]'}(${node.rowEnds[0] === 0 ? node.rowEnds.length - 1 : 0}x0)`;
        let start = 0;
        const rows = node.rowEnds.map((end) => {
            const text = node.elements
                .slice(start, end)
                .map((element) => display.Unparse(element))
                .join(',');
            start = end;
            return text;
        });
        return `${node.isCell ? '{' : '['}${rows.join(';\n')}${node.isCell ? '}' : ']'}`;
    }

    public static unparseMathML(node: NodeArrayLiteral, display: RuntimeDisplay): string {
        const empty = !node.elements.length || node.rowEnds[0] === 0;
        let start = 0;
        const rows = (empty ? [] : node.rowEnds)
            .map((end) => {
                const text = node.elements
                    .slice(start, end)
                    .map((element) => `<mtd>${display.UnparserMathML(element)}</mtd>`)
                    .join('');
                start = end;
                return `<mtr>${text}</mtr>`;
            })
            .join('');
        const table = `<mrow><mo fence="true" stretchy="true">${node.isCell ? '{' : '['}</mo><mtable>${rows || '<mspace width="0.5em"/>'}</mtable><mo fence="true" stretchy="true">${node.isCell ? '}' : ']'}</mo></mrow>`;
        return empty
            ? `${table}<mo fence="true" stretchy="true">(</mo><mn>${node.rowEnds[0] === 0 ? node.rowEnds.length - 1 : 0}</mn><mi>&times;</mi><mn>0</mn><mo fence="true" stretchy="true">)</mo>`
            : table;
    }
}
