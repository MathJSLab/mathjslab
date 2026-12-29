import { MultiArrayStorage } from './MultiArrayStorage';
import { Complex } from './Complex';
import { createInProcessMathJSLabRuntime } from './InProcessRuntime';
import { MultiArray } from './MultiArray';
import { PolynomialFitting } from './PolynomialFitting';

const cases = [
    'p=polyfit([0,1,2],[1,4,9],2); isequal(size(p),[1,3]) && all(abs(p-[1,2,1])<1e-11)',
    'p=polyfit([-2;-1;0;1;2],[5,2,1,2,5],2); all(abs(p-[1,0,1])<1e-11)',
    'p=polyfit([3,0,2,1],[16,1,9,4],2); all(abs(p-[1,2,1])<1e-11)',
    'x=[-2,-1,0,1,2]; p=polyfit(x,polyval([2,-3,4,5],x),3); all(abs(p-[2,-3,4,5])<1e-10)',
    'x=0:3; y=[1,2,2,4]; p=polyfit(x,y,1); r=y-polyval(p,x); all(abs(p-[0.9,0.9])<1e-12) && abs(sum(r))<1e-12 && abs(sum(x.*r))<1e-12',
    'abs(polyfit([9,9,9],[1;3;8],0)-4)<1e-12 && polyfit(7,9,0)==9',
    'p=polyfit([0,0,1,1],[1,3,5,7],1); all(abs(p-[4,2])<1e-12)',
    'x=[-1,0,1,2]; y=(2+3*i)*x+(1-2*i); p=polyfit(x,y,1); all(abs(p-[2+3*i,1-2*i])<1e-11)',
    'p=polyfit([false,true],[false,true],1); all(abs(p-[1,0])<1e-12)',
    'p=polyfit([-1,0,1],[0,0,0],2); all(abs(p)<1e-12)',
    'X=[3,0,2,1]; Y=[16;1;9;4]; polyfit(X,Y,2); isequal(X,[3,0,2,1]) && isequal(Y,[16;1;9;4])',
    'nargin("polyfit")==3 && nargout("polyfit")==1',
];
const rejected = [
    'polyfit()',
    'polyfit([0,1],[2,3])',
    'polyfit([0,1],[2,3],1,0)',
    '[p,S]=polyfit([0,1],[2,3],1)',
    '[p,S,mu]=polyfit([0,1],[2,3],1)',
    'polyfit([],[],0)',
    'polyfit([0,1],[2,3,4],1)',
    'polyfit([0,1],[2,3],2)',
    'polyfit([0,1],[2,3],-1)',
    'polyfit([0,1],[2,3],0.5)',
    'polyfit([0,1],[2,3],Inf)',
    'polyfit([0,1],[2,3],NaN)',
    'polyfit([0,1],[2,3],i)',
    'polyfit([0,1],[2,3],true)',
    'polyfit([0,1],[2,3],[true,false])',
    'polyfit([0,1],[2,3],[0,1])',
    'polyfit([0,1],[2,3],{1})',
    'polyfit([0,i],[2,3],1)',
    'polyfit([0,Inf],[2,3],1)',
    'polyfit([0,NaN],[2,3],1)',
    'polyfit([0,1],[2,Inf],1)',
    'polyfit([0,1],[2,NaN],1)',
    'polyfit({0,1},[2,3],1)',
    'polyfit([0,1],{2,3},1)',
    'polyfit("text",[2,3],1)',
    'polyfit([0,1;2,3],[2,3;4,5],1)',
    'polyfit([0,1,2,3],[2,3;4,5],1)',
    'polyfit([0,0],[2,3],1)',
    'polyfit([1,1,1],[2,3,4],1)',
    'polyfit([0,1,1],[2,3,4],2)',
];

describe('polyfit finite full-rank vector subset', () => {
    test.each(['number', 'decimal'] as const)('checks least squares, coefficient order and domain boundaries with %s', async (engine) => {
        const runtime = createInProcessMathJSLabRuntime();
        try {
            const session = await runtime.createSession({ numeric: { engine } });
            for (const source of cases) {
                const result = await session.execute(source);
                expect({ source, diagnostics: result.diagnostics, output: result.outputs[0] }).toMatchObject({ source, diagnostics: [], output: { text: 'true\n' } });
            }
            for (const source of rejected) {
                const result = await session.execute(source);
                expect({ source, status: result.status }).toEqual({ source, status: 'error' });
            }
        } finally {
            await runtime.dispose();
        }
    });

    test('preserves decimal-only observation and coordinate distinctions', async () => {
        const runtime = createInProcessMathJSLabRuntime();
        try {
            const session = await runtime.createSession({ numeric: { engine: 'decimal', complex: { precision: 70 } } });
            const result = await session.execute(
                'p=polyfit([0,1,2],[1,1+2e-30,1+4e-30],1); q=polyfit([1,1+1e-30,1+2e-30],[3,3+2e-30,3+4e-30],1); abs(p(1)/2e-30-1)<1e-25 && abs(p(2)-1)<1e-50 && all(abs(q-[2,1])<1e-25)',
            );
            expect(result.diagnostics).toEqual([]);
            expect(result.outputs[0]).toMatchObject({ text: 'true\n' });
        } finally {
            await runtime.dispose();
        }
    });

    test.each(['number', 'decimal'] as const)('rejects insufficient numerical rank without writing the destination on %s', async (engine) => {
        const runtime = createInProcessMathJSLabRuntime();
        try {
            const session = await runtime.createSession({ numeric: { engine, complex: { precision: 16 } } });
            await session.execute('p=99;');
            const result = await session.execute('p=polyfit([1,1+1e-16,1+2e-16],[1,2,3],1);');
            expect(result.status).toBe('error');
            expect(JSON.stringify(result.diagnostics)).toMatch(/rank-deficient/);
            expect((await session.execute('p')).outputs[0]).toMatchObject({ text: '99\n' });
        } finally {
            await runtime.dispose();
        }
    });

    test.each(['number', 'decimal'] as const)('scales extreme coordinates and observations before factorization on %s', async (engine) => {
        const runtime = createInProcessMathJSLabRuntime();
        try {
            const session = await runtime.createSession({ numeric: { engine } });
            const result = await session.execute(
                'p=polyfit([-1e150,0,1e150],[1e300,0,1e300],2); q=polyfit([-1e-150,0,1e-150],[1e-300,0,1e-300],2); c=polyfit([0,1,2],[1e308,1e308,1e308],0); abs(p(1)-1)<1e-11 && abs(q(1)-1)<1e-11 && abs(c/1e308-1)<1e-12',
            );
            expect(result.diagnostics).toEqual([]);
            expect(result.outputs[0]).toMatchObject({ text: 'true\n' });
        } finally {
            await runtime.dispose();
        }
    });

    test('reports coefficient overflow on number while decimal retains the scale', async () => {
        const runtime = createInProcessMathJSLabRuntime();
        try {
            const native = await runtime.createSession({ numeric: { engine: 'number' } });
            const decimal = await runtime.createSession({ numeric: { engine: 'decimal', complex: { precision: 70, precisionCompare: 50 } } });
            const failed = await native.execute('p=polyfit([0,1e-308],[0,10],1);');
            expect(failed.status).toBe('error');
            expect(JSON.stringify(failed.diagnostics)).toMatch(/numerical range/);
            const result = await decimal.execute('p=polyfit([0,1e-308],[0,10],1); p(1)/1e309');
            expect(result.diagnostics).toEqual([]);
            expect(result.outputs.find((output) => output.type === 'data')).toMatchObject({ type: 'data', value: { type: 'complex', real: '1', imaginary: '0' } });
        } finally {
            await runtime.dispose();
        }
    });

    test('native fitting preserves samples and returns fresh coefficients', () => {
        const x = MultiArray.toRowVector([Complex.zero(), Complex.one()]);
        const y = MultiArray.toColumnVector([Complex.one(), Complex.create(3)]);
        const result = PolynomialFitting.polyfit(x, y, Complex.one()) as MultiArray;
        expect(result.dimension).toEqual([1, 2]);
        expect(Complex.realToNumber(result.array[MultiArrayStorage.rowColumnIndex(result.dimension, 0, 0)] as import('./Complex').ComplexType)).toBeCloseTo(2, 12);
        expect(Complex.realToNumber(y.array[MultiArrayStorage.rowColumnIndex(y.dimension, 1, 0)] as import('./Complex').ComplexType)).toBe(3);
        expect(result.array[MultiArrayStorage.rowColumnIndex(result.dimension, 0, 1)]).not.toBe(y.array[MultiArrayStorage.rowColumnIndex(y.dimension, 0, 0)]);
        expect(Complex.realToNumber(x.array[MultiArrayStorage.rowColumnIndex(x.dimension, 0, 0)] as import('./Complex').ComplexType)).toBe(0);
    });

    test('retains inputs once in order across waits', async () => {
        let waits = 0;
        const runtime = createInProcessMathJSLabRuntime({
            host: {
                request: async () => {
                    waits++;
                    return {};
                },
            },
        });
        try {
            const session = await runtime.createSession();
            const result = await session.execute(
                'global order; order=[]; function v=fitArg(v,k), global order; order(end+1)=k; pause(0.001); end; p=polyfit(fitArg([0,1,2],1),fitArg([1,4,9],2),fitArg(2,3)); all(abs(p-[1,2,1])<1e-11) && isequal(order,1:3)',
            );
            expect(result.diagnostics).toEqual([]);
            expect(result.outputs[0]).toMatchObject({ text: 'true\n' });
            expect(waits).toBe(3);
        } finally {
            await runtime.dispose();
        }
    });
});
