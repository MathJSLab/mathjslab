import { AST, type NodeArrayLiteral, type NodeList } from './AST';
import { Complex, type ComplexType } from './Complex';
import { Interpreter } from './Interpreter';
import { MultiArray } from './MultiArray';
import { ClassMember } from './ClassMember';
import { CharString } from './CharString';
import { RuntimeValueCodec } from './RuntimeValueCodec';
import { createInProcessMathJSLabRuntime } from './InProcessRuntime';

const literal = (interpreter: Interpreter, source: string): NodeArrayLiteral => {
    const node = (interpreter.Parse(source) as NodeList).list[0];
    expect(AST.isNodeArrayLiteral(node)).toBe(true);
    if (!AST.isNodeArrayLiteral(node)) throw new Error('Expected literal syntax');
    return node;
};
const effects = (wait: boolean) => `global literalTrace; literalTrace=[];
function y=literalMark(x)
 global literalTrace;
 literalTrace(end+1)=x;
 ${wait ? 'pause(0);' : ''}
 y=x;
end
R=[literalMark(1),literalMark(2);literalMark(3),literalMark(4)]; literalTrace`;

describe.each(['number', 'decimal'] as const)('Array literal syntax (%s)', (backend) => {
    let previous: typeof Complex.engine;
    beforeEach(() => {
        previous = Complex.engine;
        Complex.engine = backend;
    });
    afterEach(() => {
        Complex.engine = previous;
    });

    it('keeps unequal expression rows in syntax without creating MultiArray storage', () => {
        const interpreter = Interpreter.Create();
        const first = jest.spyOn(AST, 'firstRow');
        const append = jest.spyOn(AST, 'appendRow');
        try {
            const node = literal(interpreter, '[A,A;1 2 3 4]');
            expect(node.rowEnds).toEqual([2, 6]);
            expect(node.elements).toHaveLength(6);
            expect(MultiArray.isInstanceOf(node)).toBe(false);
            expect('array' in node).toBe(false);
            expect('dimension' in node).toBe(false);
            node.elements.forEach((element) => expect(element.parent).toBe(node));
            expect(first).not.toHaveBeenCalled();
            expect(append).not.toHaveBeenCalled();
        } finally {
            first.mockRestore();
            append.mockRestore();
        }
    });

    it('materializes expanded operands directly as a regular column-major value', () => {
        const interpreter = Interpreter.Create();
        interpreter.Execute('A=[1 2;3 4];');
        const node = literal(interpreter, '[A,A;1 2 3 4]');
        const value = interpreter.Evaluator(node) as MultiArray;
        expect(value).toBeInstanceOf(MultiArray);
        expect(value.dimension).toEqual([3, 4]);
        expect(value.array.map((item) => Complex.realToNumber(item as ComplexType))).toEqual([1, 3, 1, 2, 4, 2, 1, 3, 3, 2, 4, 4]);
        expect(value.array).toHaveLength(12);
        // Evaluation does not replace expressions with their evaluated values.
        expect(AST.isNodeIdentifier(node.elements[0])).toBe(true);
        expect(node.rowEnds).toEqual([2, 6]);
        const encoded = RuntimeValueCodec.encode(value);
        expect(encoded.type).toBe('array');
        if (encoded.type !== 'array' || !encoded.packed) throw new Error('Expected numeric wire fixture');
        expect(Array.from(encoded.packed.real)).toEqual([1, 2, 1, 2, 3, 4, 3, 4, 1, 2, 3, 4]);
    });

    it.each(['[1,2;3,4]', '{1,2;3,4}', '[]', '{}'])('preserves textual and MathML presentation for %s', (source) => {
        const interpreter = Interpreter.Create();
        const node = literal(interpreter, source);
        const value = interpreter.Evaluator(node);
        expect(interpreter.Unparse(node)).toBe(interpreter.Unparse(value));
        expect(interpreter.UnparserMathML(node)).toBe(interpreter.UnparserMathML(value));
    });

    it('preserves separate target lists, nested literals and end ownership', () => {
        const interpreter = Interpreter.Create();
        const assignment = (interpreter.Parse('[a,b]=size([1,2])') as NodeList).list[0];
        expect(AST.isNodeAssignmentOperation(assignment)).toBe(true);
        if (!AST.isNodeAssignmentOperation(assignment)) throw new Error('Expected assignment');
        expect(MultiArray.isInstanceOf(assignment.left)).toBe(true);
        const output = interpreter.Execute('[a,b]=size([1,2]); A=[10,20,30]; A([a,end])');
        expect(interpreter.Unparse(output).endsWith('[10,30]\n')).toBe(true);
        const nested = literal(interpreter, '{[1,2],{3}}');
        expect(nested.isCell).toBe(true);
        expect(nested.elements.every(AST.isNodeArrayLiteral)).toBe(true);
    });

    it('preserves column traversal and rejection of missing entries in class attributes', () => {
        const interpreter = Interpreter.Create();
        const value = literal(interpreter, '{?First,?Third;?Second,?Fourth}');
        const attribute = { type: 'CLASS_ATTRIBUTE' as const, id: 'Access', value };
        expect(ClassMember.attributeValue(attribute)).toBe('{?First,?Second,?Third,?Fourth}');
        expect(ClassMember.classNameListFromAttribute(attribute)).toEqual(['First', 'Second', 'Third', 'Fourth']);
        attribute.value = literal(interpreter, '{?First;?Second,?Third}');
        expect(ClassMember.attributeValue(attribute)).toBeNull();
        expect(ClassMember.classNameListFromAttribute(attribute)).toBeNull();
        attribute.value = literal(interpreter, '{}');
        expect(ClassMember.classNameListFromAttribute(attribute)).toEqual([]);
    });

    it.each(['horzcat', 'vertcat'] as const)('preserves final normalization after an overloaded %s', (direction) => {
        const interpreter = Interpreter.Create();
        const text = CharString.create('x');
        const overloaded = MultiArray.firstRow([text], true);
        const hook = jest.spyOn(interpreter, 'concatenateOverload').mockImplementation((name) => (name === direction ? overloaded : undefined));
        try {
            const value = interpreter.Evaluator(literal(interpreter, direction === 'horzcat' ? '[1,2]' : '[1;2]'));
            expect(value).toBe(text);
            expect(overloaded.isCell).toBe(false);
            expect(overloaded.type).toBe(text.type);
        } finally {
            hook.mockRestore();
        }
    });

    it.each([
        { source: '[,;1]', cell: false, ends: [0, 1], shape: [1, 0], linear: [1], wire: [1] },
        { source: '{,;1}', cell: true, ends: [0, 1], shape: [1, 0], linear: [1], wire: [1] },
        { source: '[,;1 2;3]', cell: false, ends: [0, 2, 3], shape: [2, 0], linear: [1, 3, 2, undefined], wire: [1, 2, 3] },
        { source: '{,;1 2;3}', cell: true, ends: [0, 2, 3], shape: [2, 0], linear: [1, 3, 2, undefined], wire: [1, 2, 3] },
    ])('preserves the historical initially empty literal $source', ({ source, cell, ends, shape, linear, wire }) => {
        const interpreter = Interpreter.Create();
        const node = literal(interpreter, source);
        expect(node.rowEnds).toEqual(ends);
        expect('array' in node).toBe(false);
        expect('dimension' in node).toBe(false);
        node.elements.forEach((element) => expect(element.parent).toBe(node));
        const text = interpreter.Unparse(node);
        const mathML = interpreter.UnparserMathML(node);
        const result = interpreter.Evaluator(node) as MultiArray;
        expect(result.dimension).toEqual(shape);
        expect(result.type).toBe(-1);
        expect(result.isCell).toBe(cell);
        expect(Array.from(result.array, (item) => (item === undefined ? undefined : Complex.realToNumber(item as ComplexType)))).toEqual(linear);
        expect(result.array[0]).toBe(node.elements[0]);
        expect(text).toBe((cell ? '{ }' : '[ ]') + '(' + shape.join('x') + ')');
        expect(text).toBe(interpreter.Unparse(result));
        expect(mathML).toBe(interpreter.UnparserMathML(result));
        expect(RuntimeValueCodec.encode(result)).toEqual({
            type: 'array',
            dimensions: shape,
            cell,
            ...(cell
                ? { values: wire.map((value) => ({ type: 'complex', real: String(value), imaginary: '0', numericType: Complex.REAL })) }
                : { packed: { real: Float64Array.from(wire), imaginary: new Float64Array(wire.length), numericType: new Uint8Array(wire.length).fill(Complex.REAL) } }),
        });
    });

    it.each([false, true])('preserves nested unevaluated literals in empty-shape codec payloads (cell=%s)', (cell) => {
        const interpreter = Interpreter.Create();
        const node = literal(interpreter, cell ? '{,;{1,2;3}}' : '[,;[1,2;3]]');
        const result = interpreter.Evaluator(node) as MultiArray;
        expect(result.dimension).toEqual([1, 0]);
        const nested = result.array[0];
        expect(nested).toBeInstanceOf(MultiArray);
        if (!MultiArray.isInstanceOf(nested)) throw new Error('Expected historical unevaluated nested value');
        expect(nested.dimension).toEqual([2, 2]);
        expect(nested.type).toBe(-1);
        const numbers = [1, 2, 3];
        expect(RuntimeValueCodec.encode(result)).toEqual({
            type: 'array',
            dimensions: [1, 0],
            cell,
            values: [
                {
                    type: 'array',
                    dimensions: [2, 2],
                    cell,
                    ...(cell
                        ? { values: numbers.map((value) => ({ type: 'complex', real: String(value), imaginary: '0', numericType: Complex.REAL })) }
                        : { packed: { real: Float64Array.from(numbers), imaginary: new Float64Array(3), numericType: new Uint8Array(3).fill(Complex.REAL) } }),
                },
            ],
        });
    });

    it.each([false, true])('does not execute expressions after an initially empty row (cell=%s)', (cell) => {
        const interpreter = Interpreter.Create();
        interpreter.Execute('x=0;');
        const source = cell ? '{,;++x,pause(0)}' : '[,;++x,pause(0)]';
        const node = literal(interpreter, source);
        const result = interpreter.Evaluator(node) as MultiArray;
        expect(result.dimension).toEqual([1, 0]);
        expect(interpreter.Unparse(interpreter.Execute('x'))).toBe('0\n');
        expect(() => RuntimeValueCodec.encode(result)).toThrow('Unsupported runtime value');
        // Evaluate uses the retained driver because pause is an execution call.
        interpreter.Evaluate(interpreter.Parse('R=' + source + ';'));
        expect(interpreter.Unparse(interpreter.Execute('x'))).toBe('0\n');
        expect(interpreter.Unparse(interpreter.Execute('R'))).toBe((cell ? '{ }' : '[ ]') + '(1x0)\n');
    });

    it.each([
        { source: '[,;1]', text: '[ ](1x0)' },
        { source: '{,;1}', text: '{ }(1x0)' },
        { source: '[,;pause(0)]', text: '[ ](1x0)' },
        { source: '{,;pause(0)}', text: '{ }(1x0)' },
    ])('preserves output suppression for the initially empty literal $source', ({ source, text }) => {
        const interpreter = Interpreter.Create();
        const tree = interpreter.Parse(source + ';42') as NodeList;
        const node = tree.list[0];
        expect(AST.isNodeArrayLiteral(node)).toBe(true);
        expect(node.omitOutput).toBe(true);
        const value = interpreter.Evaluator(node) as MultiArray;
        expect(value).toBeInstanceOf(MultiArray);
        expect(value.dimension).toEqual([1, 0]);
        expect(Reflect.get(value, 'omitOutput')).toBe(true);
        // pause selects retained execution, but the historical empty-width
        // short circuit must still skip the expression and suppress its value.
        expect(interpreter.Unparse(interpreter.Evaluate(tree))).toBe('42\n');
        expect(interpreter.Unparse(interpreter.Execute(source + ',42'))).toBe(text + '\n42\n');
    });

    it('preserves initially empty target lists and class-attribute traversal', () => {
        const interpreter = Interpreter.Create();
        const assignment = (interpreter.Parse('[,;a]=7') as NodeList).list[0];
        if (!AST.isNodeAssignmentOperation(assignment) || !MultiArray.isInstanceOf(assignment.left)) throw new Error('Expected legacy target list');
        expect(assignment.left.dimension).toEqual([1, 0]);
        expect(AST.isNodeIdentifier(assignment.left.array[0])).toBe(true);
        const value = literal(interpreter, '{,;?First,?Third;?Second,?Fourth}');
        const attribute = { type: 'CLASS_ATTRIBUTE' as const, id: 'Access', value };
        expect(ClassMember.attributeValue(attribute)).toBe('{?First,?Second,?Third,?Fourth}');
        expect(ClassMember.classNameListFromAttribute(attribute)).toEqual(['First', 'Second', 'Third', 'Fourth']);
    });

    it('reads tall class-attribute literals without spreading rows as call arguments', () => {
        const count = 150000;
        const value: NodeArrayLiteral = {
            type: 'ARRAY_LITERAL',
            isCell: true,
            elements: new Array(count).fill(AST.nodeIdentifier('SomeClass')),
            rowEnds: Array.from({ length: count }, (_, index) => index + 1),
        };
        const names = ClassMember.classNameListFromAttribute({ type: 'CLASS_ATTRIBUTE', id: 'InferiorClasses', value });
        expect(names).toHaveLength(count);
        expect(names?.every((name) => name === 'SomeClass')).toBe(true);
    });

    it('preserves which name-value dependency is reported first', () => {
        const interpreter = Interpreter.Create();
        expect(() =>
            interpreter.Execute(`function y=literalOptions(opts)
arguments
 opts.First=1
 opts.Second=2
 opts.Max=[1,opts.Second;opts.First,1]
end
y=1;
end`),
        ).toThrow("name-value argument 'opts.First'");
    });

    it('preserves one evaluation per expression and deferred vertical dimension errors', () => {
        const interpreter = Interpreter.Create();
        expect(interpreter.Unparse(interpreter.Execute(effects(false))).endsWith('[1,2,3,4]\n')).toBe(true);
        expect(() => interpreter.Execute('literalTrace=[]; [literalMark(1),literalMark(2);literalMark(3)]')).toThrow('evaluate: dimension mismatch');
        expect(interpreter.Unparse(interpreter.Execute('literalTrace'))).toBe('[1,2,3]\n');
    });

    it('retains the literal through host waits without replaying expressions', async () => {
        let waits = 0;
        const runtime = createInProcessMathJSLabRuntime({
            host: {
                request: async () => {
                    waits++;
                    return {};
                },
            },
        });
        const session = await runtime.createSession({ numeric: { engine: backend } });
        try {
            const result = await session.execute(effects(true));
            expect(result.status).toBe('success');
            expect(waits).toBe(4);
            expect(result.outputs).toContainEqual(expect.objectContaining({ type: 'text', text: '[1,2,3,4]\n' }));
            const again = await session.execute('R');
            expect(again.status).toBe('success');
            expect(again.outputs).toContainEqual(expect.objectContaining({ type: 'text', text: '[1,2;\n3,4]\n' }));
        } finally {
            await runtime.dispose();
        }
    });
});
