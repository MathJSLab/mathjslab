import { MultiArrayStorage } from './MultiArrayStorage';
import { Complex } from './Complex';
import { Interpolation } from './Interpolation';
import { MultiArray } from './MultiArray';
import { createInProcessMathJSLabRuntime } from './InProcessRuntime';

const cases = [
    'isequal(interp1([0,1,3],[0,10,14],[0.5,2]),[5,12])',
    'isequal(interp1([3,1,0],[14,10,0],[-1,0.5,2,4],"linear","extrap"),[-10,5,12,16])',
    'isinf(interp1([0,1],[2,4],2,"linear",Inf)) && isnan(interp1([0,1],[2,4],2,"linear",NaN))',
    "interp1([0,1],[2,4],0.5,'linear')==3",
    'isequal(interp1([0,1,3],[0,2,6],[0,0.5,1,2,3]),[0,1,2,4,6])',
    'isequal(interp1([3,1,0],[6;2;0],[3;2;0.5;0]),[6;4;1;0])',
    'isequal(interp1([0;1;3],[0,2,6],[2,0;3,1]),[4,0;6,2])',
    'Q=reshape([0,0.5,1,1.5,2,2.5,3,0],[2,2,2]); isequal(interp1([0,3],[0,6],Q),2*Q)',
    'isequal(size(interp1([0,1],[2,3],zeros(0,3))),[0,3]) && isempty(interp1([0,1],[2,3],[]))',
    'interp1([0,2],[1,5],1)==3 && interp1([0,2],[1,5],1,"linear")==3',
    'R=interp1([0,1],[2,4],[-1,0,1,2]); all(isnan(R([1,4]))) && isequal(R([2,3]),[2,4])',
    'isequal(interp1([0,1],[2,4],[-1,0.5,2],"linear",-7),[-7,3,-7])',
    'isequal(interp1([1,0],[4,2],[-1,0.5,2],"linear","extrap"),[0,3,6])',
    'isequal(interp1([0,2],[1+i,5+3*i],[0,1,2]),[1+i,3+2*i,5+3*i])',
    'interp1([0,1],[2,4],-1,"linear",3+i)==3+i',
    'isnan(interp1([0,1],[2,4],NaN,"linear",0)) && isnan(interp1([0,1],[2,4],NaN,"linear","extrap"))',
    'isequal(interp1([false,true],[false,true],[0,0.5,1]),[0,0.5,1])',
    'X=[3,1,0]; V=[6;2;0]; Q=[0,2]; interp1(X,V,Q); isequal(X,[3,1,0]) && isequal(V,[6;2;0]) && isequal(Q,[0,2])',
    'nargin("interp1")==-5 && nargout("interp1")==1',
];
const rejected = [
    'interp1()',
    'interp1([1,2],[1,2])',
    'interp1([0,1],[2,3],0,"linear",0,1)',
    '[a,b]=interp1([0,1],[2,3],0.5)',
    'interp1([0,1],[2,3],0,"nearest")',
    'interp1([0,1],[2,3],0,"*linear")',
    'interp1([0,1],[2,3],0,"extrap")',
    'interp1([0,1],[2,3],0,"linear","pp")',
    'interp1([0,1],[2,3],0,"linear",[1,2])',
    'interp1([0,1],[2,3],0,"linear",{1})',
    'interp1([0,1,1],[2,3,4],0)',
    'interp1([1,1],[2,3],0)',
    'interp1([0,2,1],[2,3,4],0)',
    'interp1(0,2,0)',
    'interp1([],[],[])',
    'interp1([0,1],[2,3,4],0)',
    'interp1([0,1;2,3],[2,3;4,5],0)',
    'interp1([0,1,2,3],[2,3;4,5],0)',
    'interp1([0,i],[2,3],0)',
    'interp1([0,Inf],[2,3],0)',
    'interp1([0,NaN],[2,3],0)',
    'interp1([0,1],[2,Inf],0)',
    'interp1([0,1],[2,NaN],0)',
    'interp1([0,1],[2,3],i)',
    'interp1([0,1],[2,3],Inf)',
    'interp1([0,1],[2,3],-Inf)',
    'interp1({0,1},[2,3],0)',
    'interp1([0,1],{2,3},0)',
    'interp1([0,1],[2,3],"text")',
];

describe('interp1 linear vector subset', () => {
    test.each(['number', 'decimal'] as const)('checks values, shapes and rejection boundaries on %s', async (engine) => {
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

    test('preserves decimal coordinate distinctions and sample increments below binary64 resolution', async () => {
        const runtime = createInProcessMathJSLabRuntime();
        try {
            const session = await runtime.createSession({ numeric: { engine: 'decimal', complex: { precision: 60 } } });
            const result = await session.execute('X=[1,1+2e-30,1+4e-30]; V=[2,2+4e-30,2+8e-30]; R=interp1(X,V,1+3e-30); abs((R-2)/1e-30-6)<1e-20 && interp1(X,[0,2,4],1+2e-30)==2');
            expect(result.diagnostics).toEqual([]);
            expect(result.outputs[0]).toMatchObject({ text: 'true\n' });
        } finally {
            await runtime.dispose();
        }
    });

    test('avoids overflow in finite binary64 coordinate spans and opposite-sign sample differences', async () => {
        const runtime = createInProcessMathJSLabRuntime();
        try {
            const session = await runtime.createSession({ numeric: { engine: 'number' } });
            const result = await session.execute('interp1([-1e308,1e308],[-1e308,1e308],0)==0 && interp1([0,1],[-1e308,1e308],0.5)==0 && interp1([0,1],[1e308,1e308],0.5)==1e308');
            expect(result.diagnostics).toEqual([]);
            expect(result.outputs[0]).toMatchObject({ text: 'true\n' });
        } finally {
            await runtime.dispose();
        }
    });

    test('copies exact knots and does not reorder or alias caller-owned samples', () => {
        const x = MultiArray.toRowVector([Complex.create(2), Complex.zero()]);
        const v = MultiArray.toRowVector([Complex.create(7), Complex.one()]);
        const result = Interpolation.interp1(x, v, Complex.create(2));
        expect(Complex.realToNumber(result as import('./Complex').ComplexType)).toBe(7);
        expect(result).not.toBe(v.array[MultiArrayStorage.rowColumnIndex(v.dimension, 0, 0)]);
        expect(MultiArray.linearize(x).map((value) => Complex.realToNumber(value as import('./Complex').ComplexType))).toEqual([2, 0]);
        expect(MultiArray.linearize(v).map((value) => Complex.realToNumber(value as import('./Complex').ComplexType))).toEqual([7, 1]);
    });

    test('retains all five arguments once across host waits', async () => {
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
                'global order; order=[]; function value=arg(value,k), global order; order(end+1)=k; pause(0.001); end; R=interp1(arg([0,1],1),arg([2,4],2),arg([-1,0.5,2],3),arg("linear",4),arg("extrap",5)); isequal(R,[0,3,6]) && isequal(order,1:5)',
            );
            expect(result.diagnostics).toEqual([]);
            expect(result.outputs[0]).toMatchObject({ text: 'true\n' });
            expect(waits).toBe(5);
        } finally {
            await runtime.dispose();
        }
    });
});
