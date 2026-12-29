import { CharString, StringQuoteCharacter } from './CharString';
import { Complex, ComplexType } from './Complex';
import { FunctionHandle } from './FunctionHandle';
import { type ElementType, MultiArray } from './MultiArray';
import { ArrayLiteral } from './ArrayLiteral';

/**
 * Normalized AST and runtime node contracts used by parser, evaluator,
 * unparser, MathML rendering, and diagnostics.
 *
 * Parser actions should create nodes through `AST` factory methods whenever
 * possible. The factories encode parent-pointer conventions, output/answer
 * suppression flags, and MATLAB/Octave-specific structural choices such as
 * return lists, command-form calls, `arguments` blocks, and `classdef` sections.
 */

/**
 * Operators accepted by the normalized expression AST.
 *
 * Suffix/prefix encodings such as `+_`, `_++`, and `.'` disambiguate source
 * syntax that shares a token but has different precedence or operand position.
 */
type OperatorType =
    | '+'
    | '-'
    | '.*'
    | '*'
    | './'
    | '/'
    | '.\\'
    | '\\'
    | '.^'
    | '^'
    | '.**'
    | '**'
    | '<'
    | '<='
    | '=='
    | '>='
    | '>'
    | '!='
    | '~='
    | '&'
    | '|'
    | '&&'
    | '||'
    | '='
    | '+='
    | '-='
    | '*='
    | '/='
    | '\\='
    | '^='
    | '**='
    | '.*='
    | './='
    | '.\\='
    | '.^='
    | '.**='
    | '&='
    | '|='
    | '()'
    | '!'
    | '~'
    | '+_'
    | '-_'
    | '++_'
    | '--_'
    | ".'"
    | "'"
    | '_++'
    | '_--';

/** Assignment and compound-assignment tokens accepted by the normalized AST. */
type AssignmentOperatorType = '=' | '+=' | '-=' | '*=' | '/=' | '\\=' | '^=' | '**=' | '.*=' | './=' | '.\\=' | '.^=' | '.**=' | '&=' | '|=';

/** Prefix unary operators, including parenthesized expressions. */
type PrefixOperatorType = '()' | '!' | '~' | '+_' | '-_' | '++_' | '--_';

/** Postfix transpose and increment/decrement operators. */
type PostfixOperatorType = ".'" | "'" | '_++' | '_--';

/** Binary expression operators excluding assignment and unary forms. */
type BinaryExpressionOperatorType = Exclude<OperatorType, AssignmentOperatorType | PrefixOperatorType | PostfixOperatorType>;

/** Binary expression and assignment operator discriminants. */
type BinaryOperatorType = BinaryExpressionOperatorType | AssignmentOperatorType;

const operatorTypes: readonly OperatorType[] = [
    '+',
    '-',
    '.*',
    '*',
    './',
    '/',
    '.\\',
    '\\',
    '.^',
    '^',
    '.**',
    '**',
    '<',
    '<=',
    '==',
    '>=',
    '>',
    '!=',
    '~=',
    '&',
    '|',
    '&&',
    '||',
    '=',
    '+=',
    '-=',
    '*=',
    '/=',
    '\\=',
    '^=',
    '**=',
    '.*=',
    './=',
    '.\\=',
    '.^=',
    '.**=',
    '&=',
    '|=',
    '()',
    '!',
    '~',
    '+_',
    '-_',
    '++_',
    '--_',
    ".'",
    "'",
    '_++',
    '_--',
];

const binaryOperatorTypes: readonly BinaryOperatorType[] = [
    '+',
    '-',
    '.*',
    '*',
    './',
    '/',
    '.\\',
    '\\',
    '.^',
    '^',
    '.**',
    '**',
    '<',
    '<=',
    '==',
    '>=',
    '>',
    '!=',
    '~=',
    '&',
    '|',
    '&&',
    '||',
    '=',
    '+=',
    '-=',
    '*=',
    '/=',
    '\\=',
    '^=',
    '**=',
    '.*=',
    './=',
    '.\\=',
    '.^=',
    '.**=',
    '&=',
    '|=',
];

const assignmentOperatorTypes: readonly AssignmentOperatorType[] = ['=', '+=', '-=', '*=', '/=', '\\=', '^=', '**=', '.*=', './=', '.\\=', '.^=', '.**=', '&=', '|='];

const prefixOperatorTypes: readonly PrefixOperatorType[] = ['()', '!', '~', '+_', '-_', '++_', '--_'];

const postfixOperatorTypes: readonly PostfixOperatorType[] = [".'", "'", '_++', '_--'];

/**
 * Delimiter used by an index expression.
 *
 * Parentheses mean ordinary array/function indexing; braces mean cell-array
 * content indexing.
 */
type IndexingDelimiterType = '()' | '{}';

/**
 * Discriminant values for AST nodes and runtime objects that participate in
 * generic interpreter dispatch.
 *
 * Numeric runtime tags are used by value classes such as `Complex`,
 * `MultiArray`, and class infrastructure objects. String tags are reserved for
 * parser-created AST nodes.
 */
type NodeType =
    | 'ARRAY_LITERAL'
    | 'IDENT'
    | 'CMDWLIST'
    | 'IDX'
    | 'RANGE'
    | 'ENDRANGE'
    | 'LIST'
    | '.'
    | ':'
    | '<~>'
    | 'VOID'
    | 'RETLIST'
    | 'FCNDEF'
    | 'USERFCN'
    | 'BUILTIN'
    | 'ARGVALID'
    | 'ARGS'
    | 'GLOBAL'
    | 'PERSIST'
    | 'IMPORT'
    | 'RETURN'
    | 'BREAK'
    | 'CONTINUE'
    | 'IF'
    | 'ELSEIF'
    | 'ELSE'
    | 'SWITCH'
    | 'CASE'
    | 'WHILE'
    | 'DO_UNTIL'
    | 'FOR'
    | 'SPMD'
    | 'TRY'
    | 'UNWIND_PROTECT'
    | 'CLASSDEF'
    | 'CLASS_SECTION'
    | 'CLASS_PROPERTY'
    | 'CLASS_EVENT'
    | 'CLASS_ENUMERATION'
    | 'CLASS_ATTRIBUTE'
    | 'SUPERCLASS_CTOR'
    | 'METACLASS'
    | OperatorType;

/**
 * Table of symbolic aliases recognized by the lexer/parser layer.
 */
type AliasNameTable = Record<string, RegExp>;
type DefiningScope = unknown;

/**
 * Common metadata carried by all AST nodes.
 *
 * `parent` and `index` are best-effort navigation aids; evaluation logic should
 * not require them for correctness. `omitOutput` models MATLAB/Octave semicolon
 * suppression, while `omitAnswer` prevents helper statements such as
 * declarations and function definitions from updating `ans`.
 */
interface NodeBase {
    /** Node discriminant. */
    type: NodeType | number;
    /** Parent AST node or runtime wrapper, when known. */
    /** null marks an execution root; undefined marks an unattached node. */
    parent?: NodeBase | null;
    /** Index inside a parent list, when the node belongs to a list. */
    index?: number;
    /** Whether evaluation output should be suppressed. */
    omitOutput?: boolean;
    /** Whether the result should avoid assignment to `ans`. */
    omitAnswer?: boolean;
    /** Inclusive source start: one-based line, zero-based column, when supplied by the parser. */
    start?: { line: number; column: number };
    /** Inclusive, finite source end, including an output-suppressing external semicolon. */
    stop?: { line: number; column: number };
}

/**
 * Explicit "no value" node.
 */
interface NodeVoid extends NodeBase {
    type: 'VOID';
}

/**
 * Executable statement nodes recognized by the interpreter.
 */
type NodeStatement =
    | NodeDeclaration
    | NodeImport
    | NodeReturn
    | NodeBreak
    | NodeContinue
    | NodeIf
    | NodeSwitch
    | NodeWhile
    | NodeDoUntil
    | NodeFor
    | NodeSpmd
    | NodeTry
    | NodeUnwindProtect
    | NodeFunctionDefinition
    | NodeClassDef;

/**
 * Class-body nodes that are parsed as members or section metadata.
 */
type NodeClassMember = NodeClassSection | NodeClassProperty | NodeClassEvent | NodeClassEnumeration | NodeClassAttribute;

/**
 * Nodes accepted inside concrete classdef sections.
 */
type NodeClassSectionMember = NodeClassProperty | NodeFunctionDefinition | NodeClassEvent | NodeClassEnumeration;

/**
 * Root forms that can appear as direct interpreter input.
 */
type NodeProgramElement = NodeExpr | NodeStatement | NodeClassMember;

/**
 * Any AST node that can be used as an executable/evaluable input.
 */
type NodeInput = NodeProgramElement | NodeList;

/**
 * AST node that can appear in expression position.
 *
 * Runtime value shape accepted by expression evaluation before it is wrapped
 * into parser-created AST containers.
 */
type RuntimeExpressionValue = Exclude<ElementType, null | undefined>;

/**
 * AST node that can appear in expression position.
 *
 * Strict expression shape used by new code that can stay inside the typed AST
 * and runtime-value surface.
 */
type StrictNodeExpr =
    | RuntimeExpressionValue
    | NodeArrayLiteral
    | NodeVoid
    | NodeIdentifier
    | NodeCmdWList
    | NodeIndexExpr
    | NodeSuperclassConstructor
    | NodeMetaClass
    | NodeRange
    | NodeColon
    | NodeEndRange
    | NodeOperation
    | NodeIgnoredTarget
    | NodeIndirectRef
    | NodeImport
    | NodeReturnList;

/**
 * Non-expression AST nodes that are stored in `NodeList` while a surrounding
 * builder assembles a larger statement node.
 */
type NodeListElement =
    | NodeExpr
    | NodeElseIf
    | NodeElse
    | NodeSwitchCase
    | NodeFunctionDefinition
    | NodeArgumentValidation
    | NodeArguments
    | NodeClassSection
    | NodeClassProperty
    | NodeClassEvent
    | NodeClassEnumeration
    | NodeClassAttribute;

/**
 * AST node that can appear in expression position.
 *
 * Generated ANTLR actions and a few evaluator reducers still route mixed AST
 * shapes through `NodeExpr`. This carrier keeps that migration boundary
 * explicit while stricter hand-written code uses `StrictNodeExpr`,
 * `ExpressionBoundaryValue`, and AST guards.
 */
type LegacyNodeExprCarrier = any;

/**
 * AST node that can appear in expression position.
 *
 * The strict branch documents the intended expression domain. The legacy
 * carrier is a named migration boundary for generated parser actions and old
 * evaluator paths that still carry broader AST shapes through expression
 * slots.
 */
type NodeExpr = StrictNodeExpr | LegacyNodeExprCarrier;

/**
 * Value accepted after an explicit expression-boundary validation.
 *
 * `NodeList` is included only as an execution-result carrier for paths such as
 * `eval`/`evalin` and lazy return lists. New ordinary expression slots should
 * prefer `StrictNodeExpr` when they do not need that carrier.
 */
type ExpressionBoundaryValue = StrictNodeExpr | NodeList;

/**
 * Reserved node.
 */
interface NodeReserved extends NodeBase {}

/**
 * Literal node.
 */
interface NodeLiteral extends NodeBase {}

/** Unevaluated matrix/cell syntax. Row ends count expressions, not value columns. */
interface NodeArrayLiteral extends NodeBase {
    type: 'ARRAY_LITERAL';
    elements: ExpressionBoundaryValue[];
    rowEnds: number[];
    isCell: boolean;
}

/**
 * Name node.
 */
interface NodeIdentifier extends NodeBase {
    type: 'IDENT';
    id: string;
}

/**
 * Command word list node.
 */
interface NodeCmdWList extends NodeBase {
    type: 'CMDWLIST';
    id: string;
    args: CharString[];
}

/**
 * Expression and arguments node.
 */
interface NodeIndexExpr extends NodeBase {
    type: 'IDX';
    expr: StrictNodeExpr;
    exprEvaluated?: StrictNodeExpr;
    args: ExpressionBoundaryValue[];
    delim: IndexingDelimiterType;
}

/**
 * Explicit superclass constructor call, e.g. `obj@Base(args...)`.
 */
interface NodeSuperclassConstructor extends NodeBase {
    type: 'SUPERCLASS_CTOR';
    instance: StrictNodeExpr;
    superclass: NodeIdentifier;
    args: ExpressionBoundaryValue[];
}

/**
 * Metaclass literal, e.g. `?ClassName`.
 */
interface NodeMetaClass extends NodeBase {
    type: 'METACLASS';
    className: NodeIdentifier;
}

/**
 * Range node.
 */
interface NodeRange extends NodeBase {
    type: 'RANGE';
    start_: StrictNodeExpr;
    stop_: StrictNodeExpr;
    stride_: StrictNodeExpr | null;
}

/**
 * Colon token node used by ranges and indexing.
 */
interface NodeColon extends NodeBase {
    type: ':';
}

/**
 * `end` token node used inside indexing ranges.
 */
interface NodeEndRange extends NodeBase {
    type: 'ENDRANGE';
}

/**
 * Operation node.
 */
type NodeOperation = UnaryOperation | BinaryOperation;

/**
 * Unary operation node.
 */
type UnaryOperation = UnaryOperationL | UnaryOperationR;

/**
 * Prefix unary operation with its operand stored on `right`.
 */
type PrefixUnaryOperation = UnaryOperationR;

/**
 * Postfix unary operation with its operand stored on `left`.
 */
type PostfixUnaryOperation = UnaryOperationL;

/**
 * Right unary operation node.
 */
interface UnaryOperationR extends NodeBase {
    type: PrefixOperatorType;
    right: StrictNodeExpr;
}

/**
 * Left unary operation node.
 */
interface UnaryOperationL extends NodeBase {
    type: PostfixOperatorType;
    left: StrictNodeExpr;
}

/**
 * Binary operation.
 */
interface BinaryExpressionOperation extends NodeBase {
    type: BinaryExpressionOperatorType;
    left: StrictNodeExpr;
    right: StrictNodeExpr;
}

/** Assignment with a strict left-hand expression and explicit boundary value. */
interface AssignmentOperation extends NodeBase {
    type: AssignmentOperatorType;
    left: StrictNodeExpr;
    right: ExpressionBoundaryValue;
}

/** Discriminated union of ordinary binary expressions and assignments. */
type BinaryOperation = BinaryExpressionOperation | AssignmentOperation;

/**
 * Ignored return target (`~`) in a return or assignment list.
 */
interface NodeIgnoredTarget extends NodeBase {
    type: '<~>';
}

/**
 * Return-list entry accepted by MATLAB/Octave function definitions.
 */
type NodeFunctionReturn = NodeIdentifier | NodeIgnoredTarget;

/**
 * Declaration entry accepted by `global` and `persistent` declarations.
 */
type NodeDeclarationElement = NodeIdentifier | NodeDefaultedParameter;

/** Name forms accepted by `arguments` declarations. */
type NodeArgumentValidationName = NodeIdentifier | NodeIndirectRef;

/** Class forms accepted by argument and property validation declarations. */
type NodeArgumentClass = NodeIdentifier | NodeMetaClass | NodeList | null;

/**
 * Parameter-list entry accepted by MATLAB/Octave function definitions.
 */
type NodeFunctionParameter = NodeIdentifier | NodeIgnoredTarget | NodeOperation;

/**
 * Defaulted parameter form accepted in MATLAB/Octave function headers.
 */
type NodeDefaultedParameter = AssignmentOperation & { type: '='; left: NodeIdentifier; right: StrictNodeExpr };

/**
 * Left-hand-side expression forms accepted by assignment validation.
 */
type NodeAssignmentTarget = NodeIdentifier | NodeIgnoredTarget | NodeIndexExpr | NodeIndirectRef | MultiArray;

/**
 * List node
 */
interface NodeList extends NodeBase {
    type: 'LIST';
    list: NodeListElement[];
}

/**
 * Dot-reference node for structures and chained field access.
 */
interface NodeIndirectRef extends NodeBase {
    type: '.';
    obj: StrictNodeExpr;
    field: (string | StrictNodeExpr)[];
}

/**
 * Lazily evaluated return values keyed by result name.
 *
 * `length` is metadata, while dynamic output fields hold expression values.
 */
type ReturnHandlerResult = {
    length: number;
    [name: string]: StrictNodeExpr | number | undefined;
};

/**
 * Select a single output from a realized return handler result.
 */
type ReturnSelector = (evaluated: ReturnHandlerResult, index: number) => StrictNodeExpr;

/**
 * Materialize the outputs requested by a caller.
 */
type ReturnHandler = (length: number) => ReturnHandlerResult;

/**
 * Error callback used by AST helpers that should not depend on Interpreter.
 */
type ThrowError = (message: string) => never;

/**
 * Callable implementation stored in built-in registration tables.
 *
 * The concrete built-ins use specialized parameter and return types, so the
 * registry keeps only the common "callable" shape and lets the interpreter
 * perform the runtime dispatch.
 */
type BuiltInFunctionImplementation = Function;

/**
 * Lazy multi-output return-list node.
 */
interface NodeReturnList extends NodeBase {
    type: 'RETLIST';
    /** Select one materialized output by zero-based index. */
    selector: ReturnSelector;
    /** Materialize the caller-requested output arity. */
    handler: ReturnHandler;
    /** Marks values that should expand as a MATLAB/Octave comma-separated list. */
    commaSeparated?: boolean;
    /** Number of comma-separated elements available without forcing the handler. */
    returnListLength?: number;
}

/**
 * Common fields shared by user-defined and built-in functions.
 */
interface NodeFunction extends NodeBase {
    type: 'FCNDEF' | 'BUILTIN';
    id: string;
    mapper: boolean;
    ev: boolean[];
    func: Function | null;
    definingScope?: DefiningScope;
    /**
     * Canonical virtual source name for function-file backed definitions.
     *
     * The browser runtime has no ambient filesystem, so this stores the
     * resolver-provided `.m` source identity used by `mfilename("fullpath")`
     * and stack/introspection helpers.
     */
    sourceName?: string;
    attributes?: {
        /**
         * Per-function persistent variable storage.
         *
         * Values are copied into the call scope at function entry and copied
         * back after execution. The table lives on the function node so it
         * survives between calls while the definition remains registered.
         */
        persistent?: Record<string, RuntimeExpressionValue>;

        /**
         * Marks function definitions registered from inside another function.
         *
         * Nested functions share selected parent-scope bindings and are reported
         * as nested by introspection helpers such as `which` and `functions`.
         */
        nested?: boolean;

        /**
         * Marks a classdef method declaration without an inline function body.
         */
        prototype?: boolean;

        /**
         * Marks a subfunction registered from a function-file source.
         *
         * Function-file subfunctions share the file function table with the
         * primary function, but they are not exported to the caller/base scope.
         */
        subfunction?: boolean;
    };
}

/**
 * AST node for a MATLAB/Octave-like user function definition.
 */
interface NodeFunctionDefinition extends NodeFunction {
    type: 'FCNDEF';

    /**
     * Return variables (IDENT nodes)
     * Example: function [a,b] = f(x)
     */
    return: NodeList;

    /**
     * Formal parameters (IDENT nodes)
     */
    parameter: NodeList;

    /**
     * Argument validation blocks (MATLAB-style).
     *
     * These blocks are validated during definition registration and function
     * calls. They support Input, Output, Repeating, defaults, name-value
     * declarations, size/class declarations, and supported validator functions.
     */
    arguments: NodeList;

    /**
     * Function body statements
     */
    statements: NodeList;
}

/**
 * Declarative arity shape for built-ins.
 *
 * `arity < 0` denotes a variadic signature. The absolute value is the 1-based
 * position where variadic arguments begin, matching the convention used by
 * MATLAB/Octave `nargin`/`nargout` introspection.
 */
interface BuiltInFunctionArity {
    arity: number;
    min?: number;
    max?: number;
}

/**
 * Supported declarative validators for built-in function parameters.
 */
type BuiltInFunctionParameterValidator =
    | 'numeric'
    | 'float'
    | 'numericOrLogical'
    | 'text'
    | 'textScalar'
    | 'nonzeroLengthText'
    | 'validVariableName'
    | 'scalar'
    | 'scalarOrEmpty'
    | 'scalarOrVector'
    | 'empty'
    | 'matrix2d'
    | 'squareMatrix'
    | 'vector'
    | 'rowVector'
    | 'columnVector'
    | 'twoElement'
    | 'oneOrTwoElement'
    | 'dimension'
    | 'dimensionGreaterThanOne'
    | 'dimensionVector'
    | 'reshapeDimension'
    | 'reshapeDimensionVector'
    | 'nonempty'
    | 'positive'
    | 'nonnegative'
    | 'negative'
    | 'nonpositive'
    | 'nonzero'
    | 'nonnan'
    | 'nonmissing'
    | 'nonsparse'
    | 'sparse'
    | 'zeroOrOne'
    | 'integer'
    | 'finite'
    | 'real';

/**
 * One declarative built-in parameter.
 *
 * The signature validator uses these records to replace ad hoc argument checks
 * inside individual built-ins.
 */
interface BuiltInFunctionParameter {
    name: string;
    classes?: string[];
    validators?: BuiltInFunctionParameterValidator[];
    allowedStrings?: string[];
    identifier?: boolean;
    alternatives?: BuiltInFunctionParameter[];
    variadicGroup?: BuiltInFunctionParameter[];
    allowInfinity?: boolean;
    optional?: boolean;
    variadic?: boolean;
}

/**
 * One input overload for a built-in function.
 */
interface BuiltInFunctionInputSignature extends BuiltInFunctionArity {
    parameters?: BuiltInFunctionParameter[];
}

/**
 * Declarative built-in signature metadata.
 */
interface BuiltInFunctionSignature {
    inputs?: BuiltInFunctionInputSignature | BuiltInFunctionInputSignature[];
    outputs?: BuiltInFunctionArity | BuiltInFunctionArity[];
}

/** Registered built-in implementation paired with its declarative input/output contract. */
interface FunctionSignatureEntry {
    func: BuiltInFunctionImplementation;
    signature: BuiltInFunctionSignature;
}

/**
 * Built-in function node registered by the runtime.
 */
interface NodeBuiltInFunction extends NodeFunction {
    type: 'BUILTIN';
    /** Concrete implementation for the registered built-in. */
    func: BuiltInFunctionImplementation;
    /**
     * Optional declarative call signature used by the shared validator.
     */
    signature?: BuiltInFunctionSignature;
    UnparserMathML?: (tree: NodeInput) => string;
}

/**
 * `builtInFunctionTable` type.
 */
type BuiltInFunctionTable = Record<string, NodeBuiltInFunction>;

/**
 * User-defined function table keyed by function name.
 */
type FunctionTable = Record<string, NodeFunctionDefinition>;

/**
 * One variable binding in a scope name table.
 */
type NameEntry = {
    /**
     * Identifier that blocked evaluation when forward references are enabled.
     */
    undefinedReference?: string;

    /**
     * Bound value, if the entry has been assigned.
     */
    node?: NodeInput;

    /**
     * Marks shared entries created by `global`.
     */
    global?: boolean;
    /**
     * Tracks whether an Octave-style `global name = value` declaration has
     * already initialized this global binding.
     */
    globalInitialized?: boolean;

    /**
     * Marks function-local entries loaded from a function persistent table.
     */
    persistent?: boolean;
};

/**
 * Variable binding table keyed by identifier.
 */
type NameTable = Record<string, NameEntry>;

/**
 * Forward-reference dependency table keyed by identifier.
 */
type UndefinedReferenceTable = Record<string, Set<string>>;

/**
 * Command-form external function.
 *
 * Returning `undefined` leaves evaluation with the original command-word-list
 * node; returning a value supplies the evaluated result. Host integrations may
 * return primitive values, which the interpreter normalizes to runtime values.
 */
type CommandWordListFunction = (...args: string[]) => NodeInput | string | number | boolean | void;

/**
 * `commandWordListTable` entry type.
 */
type CommandWordListEntry = {
    func: CommandWordListFunction;
    /**
     * Keep this command name as an ordinary identifier when it is followed by
     * an assignment operator. This is needed for built-ins such as `run` and
     * `source`, which support command-form calls but are also common variable
     * names in MATLAB/Octave code.
     */
    preserveAssignment?: boolean;
};

/**
 * `commandWordListTable` type.
 */
type CommandWordListTable = Record<string, CommandWordListEntry>;

/**
 * One declaration inside an `arguments` block.
 */
interface NodeArgumentValidation extends NodeBase {
    type: 'ARGVALID';
    /**
     * Identifier or name-value target such as `opts.Name`.
     */
    name: NodeArgumentValidationName;
    /**
     * Literal/symbolic size declaration.
     */
    size: ExpressionBoundaryValue[];
    /**
     * Class declaration. May be a single identifier or a list.
     */
    class: NodeArgumentClass;
    /**
     * Validator function declarations.
     */
    functions: ExpressionBoundaryValue[];
    /**
     * Default expression, when declared for an input argument.
     */
    default: StrictNodeExpr | null;
}

/**
 * `arguments` block node.
 */
interface NodeArguments extends NodeBase {
    type: 'ARGS';
    /**
     * First block attribute kept for compatibility with existing single-attribute code paths.
     */
    attribute: NodeIdentifier | null;
    /**
     * Full MATLAB-like block attribute list, for example `Input,Repeating`.
     */
    attributes: NodeIdentifier[];
    validation: NodeArgumentValidation[];
}

/**
 * Declaration node for `global` and `persistent`.
 */
interface NodeDeclaration extends NodeBase {
    type: 'GLOBAL' | 'PERSIST';
    list: NodeDeclarationElement[];
}

/**
 * MATLAB-style package/class import declaration or import-list query.
 */
interface NodeImport extends NodeBase {
    type: 'IMPORT';
    /**
     * Fully qualified class/package imports. An empty list represents bare
     * `import`, which queries the currently visible imports.
     */
    imports: NodeIdentifier[];
}

/**
 * `return` statement node.
 */
interface NodeReturn extends NodeBase {
    type: 'RETURN';
}

/**
 * `break` statement node.
 */
interface NodeBreak extends NodeBase {
    type: 'BREAK';
}

/**
 * `continue` statement node.
 */
interface NodeContinue extends NodeBase {
    type: 'CONTINUE';
}

/**
 * `if` statement node.
 */
interface NodeIf extends NodeBase {
    type: 'IF';
    expression: StrictNodeExpr[];
    then: NodeList[];
    else: NodeList | null;
}

/**
 * `elseif` clause node.
 */
interface NodeElseIf extends NodeBase {
    type: 'ELSEIF';
    expression: StrictNodeExpr;
    then: NodeList;
}

/**
 * `else` clause node.
 */
interface NodeElse extends NodeBase {
    type: 'ELSE';
    else: NodeList;
}

/**
 * `case` clause node.
 */
interface NodeSwitchCase extends NodeBase {
    type: 'CASE';
    expression: StrictNodeExpr;
    then: NodeList;
}

/**
 * `switch` statement node.
 */
interface NodeSwitch extends NodeBase {
    type: 'SWITCH';
    expression: StrictNodeExpr;
    cases: NodeSwitchCase[];
    otherwise: NodeList | null;
}

/**
 * `while` statement node.
 */
interface NodeWhile extends NodeBase {
    type: 'WHILE';
    expression: StrictNodeExpr;
    body: NodeList;
}

/**
 * `do ... until` statement node.
 */
interface NodeDoUntil extends NodeBase {
    type: 'DO_UNTIL';
    body: NodeList;
    expression: StrictNodeExpr;
}

/**
 * `for` statement node.
 */
interface NodeFor extends NodeBase {
    type: 'FOR';
    target: NodeAssignmentTarget;
    expression: StrictNodeExpr;
    workers: StrictNodeExpr | null;
    body: NodeList;
    parallel: boolean;
}

/**
 * `spmd` statement node.
 */
interface NodeSpmd extends NodeBase {
    type: 'SPMD';
    workers: NodeList | null;
    body: NodeList;
}

/**
 * `try ... catch` statement node.
 */
interface NodeTry extends NodeBase {
    type: 'TRY';
    body: NodeList;
    catchIdentifier: NodeIdentifier | null;
    catchBody: NodeList | null;
}

/**
 * `unwind_protect ... unwind_protect_cleanup` statement node.
 */
interface NodeUnwindProtect extends NodeBase {
    type: 'UNWIND_PROTECT';
    body: NodeList;
    cleanup: NodeList;
}

/**
 * Supported `classdef` section kinds.
 */
type ClassSectionKind = 'PROPERTIES' | 'METHODS' | 'EVENTS' | 'ENUMERATION';

/**
 * Duplicate-preserving class attribute table keyed by attribute name.
 *
 * MATLAB/Octave diagnostics need to distinguish a repeated attribute from an
 * effective attribute value, so the AST keeps the full list for each key.
 */
type ClassAttributeTable = Record<string, NodeClassAttribute[]>;

/**
 * `classdef` declaration node.
 */
interface NodeClassDef extends NodeBase {
    type: 'CLASSDEF';
    /** Class name declared after `classdef`. */
    id: string;
    /** Attribute nodes declared in the class header. */
    attributes: NodeClassAttribute[];
    /** Attribute nodes grouped by name while preserving duplicates. */
    attributeTable: ClassAttributeTable;
    /** Direct superclass identifiers from the `< A & B` clause. */
    superclasses: NodeIdentifier[];
    /** Ordered `properties`, `methods`, `events`, and `enumeration` sections. */
    sections: NodeClassSection[];
}

/**
 * Section inside a `classdef` block.
 */
interface NodeClassSection extends NodeBase {
    type: 'CLASS_SECTION';
    /** Section kind, normalized independently from the concrete end keyword. */
    kind: ClassSectionKind;
    /** Section-level attributes such as `Access`, `Static`, or `Hidden`. */
    attributes: NodeClassAttribute[];
    /** Section attributes grouped by name while preserving duplicates. */
    attributeTable: ClassAttributeTable;
    /** Member list for this section. */
    members: NodeList;
}

/**
 * Property declaration inside a `properties` section.
 */
interface NodeClassProperty extends NodeBase {
    type: 'CLASS_PROPERTY';
    /** Property name as source text. */
    id: string;
    /**
     * Canonical argument-validation-shaped declaration.
     *
     * Class property declarations reuse MATLAB's `arguments` validation syntax,
     * so downstream code can validate size, class, and `mustBe*` functions
     * through the same infrastructure used for function arguments.
     */
    validation: NodeArgumentValidation;
    /** Identifier node for diagnostics and metadata construction. */
    name: NodeIdentifier;
    /** Literal/symbolic size validation list. */
    size: ExpressionBoundaryValue[];
    /** Class validation node, or an empty list/null when absent. */
    class: NodeArgumentClass;
    /** Validator function declarations. */
    functions: ExpressionBoundaryValue[];
    /** Default value expression, when declared. */
    defaultValue: StrictNodeExpr | null;
}

/**
 * Event declaration inside an `events` section.
 */
interface NodeClassEvent extends NodeBase {
    type: 'CLASS_EVENT';
    /** Event name. */
    id: string;
}

/**
 * Enumeration declaration inside an `enumeration` section.
 */
interface NodeClassEnumeration extends NodeBase {
    type: 'CLASS_ENUMERATION';
    /** Enumeration member name. */
    id: string;
    /** Constructor-like arguments attached to the member declaration. */
    args: ExpressionBoundaryValue[];
}

/**
 * Attribute declaration for `classdef`, `properties`, and `methods`.
 */
interface NodeClassAttribute extends NodeBase {
    type: 'CLASS_ATTRIBUTE';
    /** Attribute name as declared in source. */
    id: string;
    /** Optional attribute value, including identifiers, strings, cells, or negated markers. */
    value: StrictNodeExpr | null;
}

/**
 * AST (Abstract Syntax Tree) node factory methods.
 */
abstract class AST {
    /**
     * External node factory methods.
     */
    public static nodeString: (str: string, quote?: StringQuoteCharacter) => CharString = CharString.create;
    /**
     * External number factory delegates to the active backend at invocation.
     */
    public static nodeNumber: (value: string) => ComplexType = (value) => Complex.parse(value);
    /**
     * External first-row matrix factory, rebound by `reload`.
     */
    public static firstRow: <ELEMENT>(row: ElementType<ELEMENT>[], iscell?: boolean) => MultiArray<ELEMENT> = MultiArray.firstRow;
    /**
     * External row-append matrix factory, rebound by `reload`.
     */
    public static appendRow: <ELEMENT>(M: MultiArray<ELEMENT>, row: ElementType<ELEMENT>[]) => MultiArray<ELEMENT> = MultiArray.appendRow;
    /**
     * External empty-array factory, rebound by `reload`.
     */
    public static emptyArray: <ELEMENT>(iscell?: boolean | undefined) => MultiArray<ELEMENT> = MultiArray.emptyArray;

    /**
     * Reload external node factory methods.
     */
    public static readonly reload = (): void => {
        AST.nodeString = CharString.create;
        AST.nodeNumber = (value) => Complex.parse(value);
        AST.firstRow = MultiArray.firstRow;
        AST.appendRow = MultiArray.appendRow;
        AST.emptyArray = MultiArray.emptyArray;
    };

    /**
     * It makes a shallow copy of the node.
     * @param node AST node to copy.
     * @returns Shallow copy of `node`.
     */
    public static readonly nodeCopy = <T = object>(node: T): T => Object.assign({}, node);

    /**
     * Test whether an unknown value has the common AST/runtime node shape.
     */
    public static readonly isNodeBase = (value: unknown): value is NodeBase => {
        if (typeof value !== 'object' || value === null || !('type' in value)) {
            return false;
        }
        const type = Reflect.get(value, 'type');
        return typeof type === 'string' || typeof type === 'number';
    };

    /**
     * Test whether an unknown value is an identifier node.
     */
    public static readonly isNodeIdentifier = (value: unknown): value is NodeIdentifier => AST.isNodeBase(value) && value.type === 'IDENT' && typeof Reflect.get(value, 'id') === 'string';

    /**
     * Test whether an unknown value is a list node.
     */
    public static readonly isNodeList = (value: unknown): value is NodeList => AST.isNodeBase(value) && value.type === 'LIST' && Array.isArray(Reflect.get(value, 'list'));

    public static readonly isNodeArrayLiteral = (value: unknown): value is NodeArrayLiteral =>
        AST.isNodeBase(value) &&
        value.type === 'ARRAY_LITERAL' &&
        Array.isArray(Reflect.get(value, 'elements')) &&
        Array.isArray(Reflect.get(value, 'rowEnds')) &&
        typeof Reflect.get(value, 'isCell') === 'boolean';

    /**
     * Test whether an unknown value is a command-form call node.
     */
    public static readonly isNodeCmdWList = (value: unknown): value is NodeCmdWList =>
        AST.isNodeBase(value) && value.type === 'CMDWLIST' && typeof Reflect.get(value, 'id') === 'string' && Array.isArray(Reflect.get(value, 'args'));

    /**
     * Test whether an unknown value is an index expression node.
     */
    public static readonly isNodeIndexExpr = (value: unknown): value is NodeIndexExpr =>
        AST.isNodeBase(value) && value.type === 'IDX' && (Reflect.get(value, 'delim') === '()' || Reflect.get(value, 'delim') === '{}') && Array.isArray(Reflect.get(value, 'args'));

    /**
     * Test whether an unknown value is an explicit superclass constructor call.
     */
    public static readonly isNodeSuperclassConstructor = (value: unknown): value is NodeSuperclassConstructor =>
        AST.isNodeBase(value) && value.type === 'SUPERCLASS_CTOR' && AST.isNodeIdentifier(Reflect.get(value, 'superclass')) && Array.isArray(Reflect.get(value, 'args'));

    /**
     * Test whether an unknown value is a range expression node.
     */
    public static readonly isNodeRange = (value: unknown): value is NodeRange => AST.isNodeBase(value) && value.type === 'RANGE' && 'start_' in value && 'stop_' in value;

    /**
     * Test whether an unknown value is a colon token node.
     */
    public static readonly isNodeColon = (value: unknown): value is NodeColon => AST.isNodeBase(value) && value.type === ':';

    /**
     * Test whether an unknown value is an `end` token node for indexing ranges.
     */
    public static readonly isNodeEndRange = (value: unknown): value is NodeEndRange => AST.isNodeBase(value) && value.type === 'ENDRANGE';

    /**
     * Test whether an unknown value is a dot-reference node.
     */
    public static readonly isNodeIndirectRef = (value: unknown): value is NodeIndirectRef => AST.isNodeBase(value) && value.type === '.' && Array.isArray(Reflect.get(value, 'field'));

    /**
     * Test whether an unknown value is a lazy return-list node.
     */
    public static readonly isNodeReturnList = (value: unknown): value is NodeReturnList =>
        AST.isNodeBase(value) && value.type === 'RETLIST' && typeof Reflect.get(value, 'selector') === 'function' && typeof Reflect.get(value, 'handler') === 'function';

    /**
     * Test whether an unknown value is an ignored target (`~`) node.
     */
    public static readonly isNodeIgnoredTarget = (value: unknown): value is NodeIgnoredTarget => AST.isNodeBase(value) && value.type === '<~>';

    /**
     * Test whether an unknown value is an operator expression node.
     */
    public static readonly isNodeOperation = (value: unknown): value is NodeOperation => AST.isNodeBase(value) && operatorTypes.includes(value.type as OperatorType);

    /**
     * Test whether an unknown value is a binary operator expression.
     */
    public static readonly isNodeBinaryOperation = (value: unknown): value is BinaryOperation =>
        AST.isNodeOperation(value) && binaryOperatorTypes.includes(value.type as BinaryOperatorType) && 'left' in value && 'right' in value;

    /** Test whether an unknown value is a non-assignment binary expression. */
    public static readonly isNodeBinaryExpressionOperation = (value: unknown): value is BinaryExpressionOperation =>
        AST.isNodeBinaryOperation(value) && !assignmentOperatorTypes.includes(value.type as AssignmentOperatorType);

    /** Test whether an unknown value is an assignment operation. */
    public static readonly isNodeAssignmentOperation = (value: unknown): value is AssignmentOperation =>
        AST.isNodeBinaryOperation(value) && assignmentOperatorTypes.includes(value.type as AssignmentOperatorType);

    /**
     * Test whether an unknown value is a prefix unary operator expression.
     */
    public static readonly isNodePrefixOperation = (value: unknown): value is PrefixUnaryOperation =>
        AST.isNodeOperation(value) && prefixOperatorTypes.includes(value.type as PrefixOperatorType) && 'right' in value;

    /**
     * Test whether an unknown value is a postfix unary operator expression.
     */
    public static readonly isNodePostfixOperation = (value: unknown): value is PostfixUnaryOperation =>
        AST.isNodeOperation(value) && postfixOperatorTypes.includes(value.type as PostfixOperatorType) && 'left' in value;

    /**
     * Test whether an unknown value is a function return-list entry.
     */
    public static readonly isNodeFunctionReturn = (value: unknown): value is NodeFunctionReturn => AST.isNodeIdentifier(value) || AST.isNodeIgnoredTarget(value);

    /**
     * Test whether an unknown value is a declaration-list entry.
     */
    public static readonly isNodeDeclarationElement = (value: unknown): value is NodeDeclarationElement => AST.isNodeIdentifier(value) || AST.isNodeDefaultedParameter(value);

    /** Test whether an unknown value is a valid `arguments` declaration name. */
    public static readonly isNodeArgumentValidationName = (value: unknown): value is NodeArgumentValidationName => AST.isNodeIdentifier(value) || AST.isNodeIndirectRef(value);

    /**
     * Test whether an unknown value is a defaulted function parameter.
     */
    public static readonly isNodeDefaultedParameter = (value: unknown): value is NodeDefaultedParameter =>
        AST.isNodeAssignmentOperation(value) && value.type === '=' && AST.isNodeIdentifier(value.left) && AST.isStrictNodeExpr(value.right);

    /**
     * Test whether an unknown value is a function parameter-list entry.
     */
    public static readonly isNodeFunctionParameter = (value: unknown): value is NodeFunctionParameter =>
        AST.isNodeIdentifier(value) || AST.isNodeIgnoredTarget(value) || AST.isNodeDefaultedParameter(value);

    /**
     * Test whether an unknown value is an assignment target expression.
     */
    public static readonly isNodeAssignmentTarget = (value: unknown): value is NodeAssignmentTarget =>
        AST.isNodeIdentifier(value) || AST.isNodeIgnoredTarget(value) || AST.isNodeIndexExpr(value) || AST.isNodeIndirectRef(value) || MultiArray.isInstanceOf(value);

    /**
     * Require one assignment target at a parser or public factory boundary.
     *
     * @param value Candidate assignment target.
     * @param role Description used in the diagnostic.
     * @returns The same value narrowed to `NodeAssignmentTarget`.
     */
    public static readonly requireNodeAssignmentTarget = (value: unknown, role = 'expression'): NodeAssignmentTarget => {
        // Preserve legacy assignment-target carriers; they are not value literals.
        if (AST.isNodeArrayLiteral(value)) {
            let start = 0;
            let target = MultiArray.emptyArray(value.isCell);
            for (const [index, end] of value.rowEnds.entries()) {
                const row = value.elements.slice(start, end) as ElementType<ExpressionBoundaryValue>[];
                if (index === 0) {
                    if (end > 0) target = AST.firstRow(row, value.isCell) as MultiArray;
                } else target = AST.appendRow(target, row as ElementType[]);
                start = end;
            }
            return target;
        }
        if (!AST.isNodeAssignmentTarget(value)) {
            throw new TypeError(`${role} is not an assignment target.`);
        }
        return value;
    };

    /**
     * Test whether an unknown value is a declaration statement.
     */
    public static readonly isNodeDeclaration = (value: unknown): value is NodeDeclaration => AST.isNodeBase(value) && (value.type === 'GLOBAL' || value.type === 'PERSIST');

    /**
     * Test whether an unknown value is an import declaration.
     */
    public static readonly isNodeImport = (value: unknown): value is NodeImport => AST.isNodeBase(value) && value.type === 'IMPORT' && Array.isArray((value as NodeImport).imports);

    /**
     * Test whether an unknown value is a control-flow or block statement.
     */
    public static readonly isNodeStatement = (value: unknown): value is NodeStatement =>
        AST.isNodeDeclaration(value) ||
        AST.isNodeImport(value) ||
        (AST.isNodeBase(value) &&
            (value.type === 'RETURN' ||
                value.type === 'BREAK' ||
                value.type === 'CONTINUE' ||
                value.type === 'IF' ||
                value.type === 'SWITCH' ||
                value.type === 'WHILE' ||
                value.type === 'DO_UNTIL' ||
                value.type === 'FOR' ||
                value.type === 'SPMD' ||
                value.type === 'TRY' ||
                value.type === 'UNWIND_PROTECT')) ||
        AST.isNodeFunctionDefinition(value) ||
        AST.isNodeClassDef(value);

    /**
     * Test whether an unknown value is a parsed class body member.
     */
    public static readonly isNodeClassMember = (value: unknown): value is NodeClassMember =>
        AST.isNodeClassSection(value) || AST.isNodeClassAttribute(value) || AST.isNodeClassProperty(value) || AST.isNodeClassEvent(value) || AST.isNodeClassEnumeration(value);

    /**
     * Test whether an unknown value can appear as a top-level or block body element.
     */
    public static readonly isNodeProgramElement = (value: unknown): value is NodeProgramElement => AST.isStrictNodeExpr(value) || AST.isNodeStatement(value) || AST.isNodeClassMember(value);

    /**
     * Test whether an unknown value is a function definition node.
     */
    public static readonly isNodeFunctionDefinition = (value: unknown): value is NodeFunctionDefinition => AST.isNodeBase(value) && value.type === 'FCNDEF';

    /**
     * Test whether an unknown value is a class definition node.
     */
    public static readonly isNodeClassDef = (value: unknown): value is NodeClassDef => AST.isNodeBase(value) && value.type === 'CLASSDEF';

    /**
     * Test whether an unknown value is a metaclass literal node.
     */
    public static readonly isNodeMetaClass = (value: unknown): value is NodeMetaClass =>
        AST.isNodeBase(value) && value.type === 'METACLASS' && AST.isNodeIdentifier((value as NodeMetaClass).className);

    /**
     * Test whether an unknown value is a runtime value allowed in expression position.
     */
    public static readonly isRuntimeExpressionValue = (value: unknown): value is RuntimeExpressionValue =>
        value !== null &&
        value !== undefined &&
        (MultiArray.isInstanceOf(value) ||
            Complex.isInstanceOf(value) ||
            CharString.isInstanceOf(value) ||
            (typeof value === 'object' && typeof (value as { type?: unknown }).type === 'number'));

    /**
     * Test whether an unknown value belongs to the strict expression contract.
     */
    public static readonly isStrictNodeExpr = (value: unknown): value is StrictNodeExpr =>
        AST.isRuntimeExpressionValue(value) ||
        (AST.isNodeBase(value) &&
            (value.type === 'VOID' ||
                AST.isNodeIdentifier(value) ||
                AST.isNodeArrayLiteral(value) ||
                AST.isNodeCmdWList(value) ||
                AST.isNodeIndexExpr(value) ||
                AST.isNodeSuperclassConstructor(value) ||
                AST.isNodeMetaClass(value) ||
                AST.isNodeRange(value) ||
                AST.isNodeColon(value) ||
                AST.isNodeEndRange(value) ||
                AST.isNodeOperation(value) ||
                AST.isNodeIgnoredTarget(value) ||
                AST.isNodeIndirectRef(value) ||
                AST.isNodeImport(value) ||
                AST.isNodeReturnList(value)));

    /**
     * Test whether an unknown value has passed an expression-boundary shape.
     *
     * This accepts strict expression values plus `NodeList` execution-result
     * carriers used by `eval`/`evalin` and comma-separated return paths.
     */
    public static readonly isExpressionBoundaryValue = (value: unknown): value is ExpressionBoundaryValue => AST.isStrictNodeExpr(value) || AST.isNodeList(value);

    /**
     * Validate and narrow an unknown parser/runtime value to the strict expression shape.
     *
     * @param value Candidate expression value.
     * @param role Human-readable role used in diagnostics.
     * @returns The same value narrowed to `StrictNodeExpr`.
     * @throws TypeError When `value` is a statement, list, or other non-expression carrier.
     */
    public static readonly requireStrictNodeExpr = (value: unknown, role = 'expression'): StrictNodeExpr => {
        if (!AST.isStrictNodeExpr(value)) {
            throw new TypeError(`${role} is not an expression node.`);
        }
        return value;
    };

    /**
     * Test whether an unknown value is an `arguments` block node.
     */
    public static readonly isNodeArguments = (value: unknown): value is NodeArguments => AST.isNodeBase(value) && value.type === 'ARGS' && Array.isArray((value as NodeArguments).validation);

    /**
     * Test whether an unknown value is one declaration inside an `arguments` block.
     */
    public static readonly isNodeArgumentValidation = (value: unknown): value is NodeArgumentValidation =>
        AST.isNodeBase(value) && value.type === 'ARGVALID' && 'name' in value && Array.isArray((value as NodeArgumentValidation).size);

    /**
     * Test whether an unknown value is a `case` clause node.
     */
    public static readonly isNodeSwitchCase = (value: unknown): value is NodeSwitchCase => AST.isNodeBase(value) && value.type === 'CASE';

    /**
     * Test whether an unknown value is a class section node.
     */
    public static readonly isNodeClassSection = (value: unknown): value is NodeClassSection => AST.isNodeBase(value) && value.type === 'CLASS_SECTION';

    /**
     * Test whether an unknown value is a class attribute node.
     */
    public static readonly isNodeClassAttribute = (value: unknown): value is NodeClassAttribute => AST.isNodeBase(value) && value.type === 'CLASS_ATTRIBUTE';

    /**
     * Test whether an unknown value is a class property member node.
     */
    public static readonly isNodeClassProperty = (value: unknown): value is NodeClassProperty => AST.isNodeBase(value) && value.type === 'CLASS_PROPERTY';

    /**
     * Test whether an unknown value is a class event member node.
     */
    public static readonly isNodeClassEvent = (value: unknown): value is NodeClassEvent => AST.isNodeBase(value) && value.type === 'CLASS_EVENT';

    /**
     * Test whether an unknown value is a class enumeration member node.
     */
    public static readonly isNodeClassEnumeration = (value: unknown): value is NodeClassEnumeration => AST.isNodeBase(value) && value.type === 'CLASS_ENUMERATION';

    /**
     * Create an explicit no-value node.
     */
    public static readonly nodeVoid = (): NodeVoid => ({
        type: 'VOID',
        omitAnswer: true,
        omitOutput: true,
    });

    /**
     * Create name node.
     * @param nodeid
     * @returns
     */
    public static readonly nodeIdentifier = (id: string): NodeIdentifier => ({
        type: 'IDENT',
        id: id.replace(/(\r\n|[\n\r])|[\ ]/gm, ''),
        omitAnswer: false,
        omitOutput: false,
    });

    /**
     * Create a metaclass literal node (`?ClassName`).
     */
    public static readonly nodeMetaClass = (className: NodeIdentifier): NodeMetaClass => {
        const result: NodeMetaClass = {
            type: 'METACLASS',
            className,
            omitAnswer: false,
            omitOutput: false,
        };
        result.className.parent = result;
        return result;
    };

    /**
     * Validate one value before storing it in an AST expression slot.
     *
     * Parser actions still type several intermediate values as `NodeExpr`; this
     * guard keeps hand-written factories from preserving control-flow or block
     * nodes in expression-only fields.
     */
    private static readonly factoryExpression = (value: NodeInput, role: string): StrictNodeExpr => AST.requireStrictNodeExpr(value, role);

    /**
     * Validate one expression boundary that explicitly permits a `NodeList`
     * execution-result carrier.
     */
    private static readonly factoryExpressionBoundary = (value: NodeInput, role: string): ExpressionBoundaryValue => (AST.isNodeList(value) ? value : AST.factoryExpression(value, role));

    /**
     * Validate one assignment target before storing it in a typed AST slot.
     */
    private static readonly factoryAssignmentTarget = (value: unknown, role: string): NodeAssignmentTarget => {
        if (!AST.isNodeAssignmentTarget(value)) {
            throw new TypeError(`${role} is not an expression node.`);
        }
        return value;
    };

    /** Validate an identifier or dotted name-value target. */
    private static readonly factoryArgumentValidationName = (value: unknown, role: string): NodeArgumentValidationName => {
        if (!AST.isNodeArgumentValidationName(value)) {
            throw new TypeError(`${role} is not an expression node.`);
        }
        return value;
    };

    /**
     * Validate a parser list before storing it as expression arguments.
     */
    private static readonly factoryExpressionList = (list: NodeList | null, role: string): ExpressionBoundaryValue[] =>
        list ? list.list.map((node, index) => AST.factoryExpression(node, `${role}${index + 1}`)) : [];

    /**
     * Validate a parser list before storing it as command-word arguments.
     */
    private static readonly factoryCommandWordList = (list: NodeList | null, role: string): CharString[] =>
        list
            ? list.list.map((node, index) => {
                  if (!CharString.isInstanceOf(node)) {
                      throw new TypeError(`${role}${index + 1} is not a command word.`);
                  }
                  return node;
              })
            : [];

    /**
     * Validate a parser list before storing it as a typed AST child array.
     */
    private static readonly factoryNodeList = <NODE extends NodeListElement>(list: NodeList, test: (node: NodeListElement) => node is NODE, role: string): NODE[] =>
        list.list.map((node, index) => {
            if (!test(node)) {
                throw new TypeError(`${role}${index + 1} has invalid node type.`);
            }
            return node;
        });

    /**
     * Validate a statement/body list without changing the list object stored by the parser.
     */
    private static readonly factoryProgramElementList = (list: NodeList, role: string): NodeProgramElement[] => AST.factoryNodeList(list, AST.isNodeProgramElement, role);

    /**
     * Validate matrix/cell row elements while preserving the existing delayed-evaluation carrier.
     */
    private static readonly factoryArrayElementList = (list: NodeList, role: string): ElementType<ExpressionBoundaryValue>[] => AST.factoryExpressionList(list, role);

    /**
     * Validate an optional class declaration in `arguments` and class property syntax.
     */
    private static readonly factoryArgumentClass = (value: NodeInput | null, role: string): NodeArgumentClass => {
        if (value === null || (AST.isNodeList(value) && value.list.length === 0)) {
            return value;
        }
        if (!AST.isNodeIdentifier(value) && !AST.isNodeMetaClass(value)) {
            throw new TypeError(`${role} has invalid node type.`);
        }
        return value;
    };

    /**
     * Create a command-form call node.
     *
     * Word-list commands pass their arguments as literal character strings,
     * preserving the command-line spelling rather than evaluating them as
     * expressions.
     *
     * @param nodename Registered command name.
     * @param nodelist Raw command argument words.
     * @returns Command-form AST node.
     */
    public static readonly nodeCmdWList = (nodename: NodeIdentifier, nodelist: NodeList): NodeCmdWList => {
        const result: NodeCmdWList = {
            type: 'CMDWLIST',
            id: nodename.id,
            args: AST.factoryCommandWordList(nodelist, 'command argument '),
        };
        nodename.parent = result;
        result.args.forEach((node) => {
            node.parent = result;
        });
        result.omitAnswer = true;
        result.omitOutput = false;
        return result;
    };

    /**
     * Promote an unresolved command name to a no-argument command-form call.
     *
     * MATLAB/Octave command-form syntax allows registered command names to be
     * invoked without a following word list. The lexer/parser initially see
     * that shape as an identifier; this factory keeps the contextual promotion
     * inside the AST layer instead of mutating node fields in the evaluator.
     *
     * @param nodename Identifier that resolved as a command-form command.
     * @returns Command-form AST node with an empty word-list.
     */
    public static readonly nodeEmptyCmdWList = (nodename: NodeIdentifier): NodeCmdWList => {
        const result: NodeCmdWList = {
            type: 'CMDWLIST',
            id: nodename.id,
            args: [],
            parent: nodename.parent,
            index: nodename.index,
            start: nodename.start,
            stop: nodename.stop,
            omitAnswer: true,
            omitOutput: nodename.omitOutput ?? false,
        };
        nodename.parent = result;
        return result;
    };

    /**
     * Create a call/index node with a strict receiver and validated arguments.
     * @param nodeexpr Strict expression being called or indexed.
     * @param nodelist Argument list; explicit execution carriers are allowed in arguments.
     * @param delimiter Parentheses for calls/indexing or braces for cell indexing.
     * @returns A node with parent/index metadata attached to its expression and arguments.
     * @throws TypeError When an untyped caller supplies a non-expression receiver or argument.
     */
    public static readonly nodeIndexExpr = (nodeexpr: StrictNodeExpr, nodelist: NodeList | null = null, delimiter: IndexingDelimiterType = '()'): NodeIndexExpr => {
        const result: NodeIndexExpr = {
            type: 'IDX',
            expr: AST.factoryExpression(nodeexpr, 'indexed expression'),
            args: AST.factoryExpressionList(nodelist, 'index argument '),
            delim: delimiter,
            omitAnswer: false,
            omitOutput: false,
        };
        result.expr.parent = result;
        result.args.forEach((node, index) => {
            if (AST.isNodeBase(node)) {
                node.parent = result;
                node.index = index;
            }
        });
        return result;
    };

    /**
     * Create an explicit superclass constructor call node.
     */
    public static readonly nodeSuperclassConstructor = (instance: StrictNodeExpr, superclass: NodeIdentifier, args: NodeList | null = null): NodeSuperclassConstructor => {
        const result: NodeSuperclassConstructor = {
            type: 'SUPERCLASS_CTOR',
            instance: AST.factoryExpression(instance, 'superclass constructor instance'),
            superclass,
            args: AST.factoryExpressionList(args, 'superclass constructor argument '),
            omitAnswer: false,
            omitOutput: false,
        };
        result.instance.parent = result;
        result.superclass.parent = result;
        result.args.forEach((node) => {
            if (AST.isNodeBase(node)) {
                node.parent = result;
            }
        });
        return result;
    };

    /**
     * Create range node.
     * @param start_
     * @param stop_
     * @param stride_
     * @returns NodeRange.
     */
    public static readonly nodeRange = (start_: StrictNodeExpr, stop_: StrictNodeExpr, stride_?: StrictNodeExpr): NodeRange => {
        const result: NodeRange = {
            type: 'RANGE',
            start_: AST.factoryExpression(start_, 'range start'),
            stop_: AST.factoryExpression(stop_, 'range stop'),
            stride_: stride_ ? AST.factoryExpression(stride_, 'range stride') : null,
            omitAnswer: false,
            omitOutput: false,
        };
        result.start_.parent = result;
        result.stop_.parent = result;
        if (result.stride_) {
            result.stride_.parent = result;
        }
        return result;
    };

    /**
     * Create a colon token node.
     */
    public static readonly nodeColon = (): NodeColon => ({
        type: ':',
        omitAnswer: false,
        omitOutput: false,
    });

    /**
     * Create an `end` token node for indexing ranges.
     */
    public static readonly nodeEndRange = (): NodeEndRange => ({
        type: 'ENDRANGE',
        omitAnswer: false,
        omitOutput: false,
    });

    /**
     * Node types that, by definition, should omit writing to the `ans`
     * variable.
     */
    private static readonly omitAnswerNodeOperation = new Set<NodeType | number>([
        '=',
        '+=',
        '-=',
        '*=',
        '/=',
        '\\=',
        '^=',
        '**=',
        '.*=',
        './=',
        '.\\=',
        '.^=',
        '.**=',
        '&=',
        '|=',
        '++_',
        '--_',
        '_++',
        '_--',
    ]);

    /**
     * Operations that MATLAB/Octave reject inside anonymous function bodies.
     */
    private static readonly anonymousFunctionForbiddenOperation = new Set<NodeType | number>([
        '=',
        '+=',
        '-=',
        '*=',
        '/=',
        '\\=',
        '^=',
        '**=',
        '.*=',
        './=',
        '.\\=',
        '.^=',
        '.**=',
        '&=',
        '|=',
        '++_',
        '--_',
        '_++',
        '_--',
    ]);

    /**
     * Validate the complete expression subtree of an anonymous function body.
     */
    private static readonly assertAnonymousFunctionExpression = (value: unknown): void | never => {
        if (AST.isNodeOperation(value) && AST.anonymousFunctionForbiddenOperation.has(value.type)) {
            throw new SyntaxError('anonymous function bodies cannot contain assignment, increment, or decrement operators.');
        }

        if (AST.isNodeBinaryOperation(value)) {
            AST.assertAnonymousFunctionExpression(value.left);
            AST.assertAnonymousFunctionExpression(value.right);
        } else if (AST.isNodePrefixOperation(value)) {
            AST.assertAnonymousFunctionExpression(value.right);
        } else if (AST.isNodePostfixOperation(value)) {
            AST.assertAnonymousFunctionExpression(value.left);
        } else if (AST.isNodeIndexExpr(value)) {
            AST.assertAnonymousFunctionExpression(value.expr);
            value.args.forEach(AST.assertAnonymousFunctionExpression);
        } else if (AST.isNodeSuperclassConstructor(value)) {
            AST.assertAnonymousFunctionExpression(value.instance);
            value.args.forEach(AST.assertAnonymousFunctionExpression);
        } else if (AST.isNodeRange(value)) {
            AST.assertAnonymousFunctionExpression(value.start_);
            AST.assertAnonymousFunctionExpression(value.stop_);
            if (value.stride_) {
                AST.assertAnonymousFunctionExpression(value.stride_);
            }
        } else if (AST.isNodeIndirectRef(value)) {
            AST.assertAnonymousFunctionExpression(value.obj);
            value.field.forEach((field) => {
                if (typeof field !== 'string') {
                    AST.assertAnonymousFunctionExpression(field);
                }
            });
        } else if (AST.isNodeList(value)) {
            value.list.forEach(AST.assertAnonymousFunctionExpression);
        } else if (AST.isNodeArrayLiteral(value)) {
            value.elements.forEach(AST.assertAnonymousFunctionExpression);
        } else if (MultiArray.isInstanceOf(value)) {
            MultiArray.linearize(value).forEach(AST.assertAnonymousFunctionExpression);
        } else if (FunctionHandle.isInstanceOf(value) && value.expression) {
            AST.assertAnonymousFunctionExpression(value.expression);
        }
    };

    /**
     * Validate anonymous function parameters at the AST construction boundary.
     */
    private static readonly assertFunctionSignatureList = <NODE extends NodeFunctionParameter | NodeFunctionReturn>(
        nodes: readonly NODE[],
        variadicName: 'varargin' | 'varargout',
        listKind: 'parameter' | 'return',
        functionDisplayName: string,
    ): void | never => {
        const seen = new Set<string>();
        nodes.forEach((node, index) => {
            if (AST.isNodeIgnoredTarget(node)) {
                return;
            }
            let name: string;
            if (AST.isNodeDefaultedParameter(node)) {
                if (listKind !== 'parameter' || functionDisplayName === 'anonymous function') {
                    throw new SyntaxError(`invalid ${listKind} list in ${functionDisplayName}.`);
                }
                name = node.left.id;
            } else if (AST.isNodeIdentifier(node)) {
                name = node.id;
            } else {
                throw new SyntaxError(`invalid ${listKind} list in ${functionDisplayName}.`);
            }
            if (seen.has(name)) {
                throw new SyntaxError(`duplicate ${listKind} name '${name}' in ${functionDisplayName}.`);
            }
            seen.add(name);
            if (name === variadicName && index !== nodes.length - 1) {
                throw new SyntaxError(`${variadicName} must be the last ${listKind} in ${functionDisplayName}.`);
            }
            if (AST.isNodeDefaultedParameter(node) && name === variadicName) {
                throw new SyntaxError(`${variadicName} default value is not supported in ${functionDisplayName}.`);
            }
        });
    };

    /**
     * Validate anonymous function parameters at the AST construction boundary.
     */
    private static readonly assertAnonymousFunctionParameters = (parameters: readonly NodeFunctionParameter[]): void | never => {
        AST.assertFunctionSignatureList(parameters, 'varargin', 'parameter', 'anonymous function');
    };

    /**
     * Create operator node.
     * @param op
     * @param data1
     * @param data2
     * @returns
     */
    public static readonly nodeOperation = <T extends OperatorType>(
        op: T,
        data1: StrictNodeExpr,
        data2?: T extends AssignmentOperatorType ? ExpressionBoundaryValue : StrictNodeExpr,
    ): NodeOperation => {
        let result: NodeOperation;
        switch (op) {
            case '+':
            case '-':
            case '.*':
            case '*':
            case './':
            case '/':
            case '.\\':
            case '\\':
            case '.^':
            case '^':
            case '.**':
            case '**':
            case '<':
            case '<=':
            case '==':
            case '>=':
            case '>':
            case '!=':
            case '~=':
            case '&':
            case '|':
            case '&&':
            case '||':
                if (typeof data2 === 'undefined') {
                    throw new TypeError(`right operand for ${op} is missing.`);
                }
                result = {
                    type: op,
                    left: AST.factoryExpression(data1, `left operand for ${op}`),
                    right: AST.factoryExpression(data2, `right operand for ${op}`),
                };
                result.left.parent = result;
                result.right.parent = result;
                break;
            case '=':
            case '+=':
            case '-=':
            case '*=':
            case '/=':
            case '\\=':
            case '^=':
            case '**=':
            case '.*=':
            case './=':
            case '.\\=':
            case '.^=':
            case '.**=':
            case '&=':
            case '|=':
                if (typeof data2 === 'undefined') {
                    throw new TypeError(`right operand for ${op} is missing.`);
                }
                result = {
                    type: op,
                    left: AST.factoryExpression(AST.isNodeArrayLiteral(data1) ? AST.requireNodeAssignmentTarget(data1) : data1, `left operand for ${op}`),
                    right: AST.factoryExpressionBoundary(data2, `right operand for ${op}`),
                };
                result.left.parent = result;
                result.right.parent = result;
                break;
            case '()':
            case '!':
            case '~':
            case '+_':
            case '-_':
            case '++_':
            case '--_':
                result = { type: op, right: AST.factoryExpression(data1, `operand for ${op}`) };
                (result as UnaryOperationR).right.parent = result;
                break;
            case ".'":
            case "'":
            case '_++':
            case '_--':
                result = { type: op, left: AST.factoryExpression(data1, `operand for ${op}`) };
                (result as UnaryOperationL).left.parent = result;
                break;
            default:
                result = { type: `INVALID:${op}` as NodeType } as NodeOperation;
                break;
        }
        result.omitAnswer = AST.omitAnswerNodeOperation.has(result.type);
        result.omitOutput = false;
        return result;
    };

    /**
     * Create a defaulted declaration/parameter entry.
     *
     * MATLAB/Octave use the assignment token in function parameter lists and
     * persistent declarations. This helper preserves the regular binary
     * operation shape while exposing the narrower AST contract consumed by
     * declaration and parameter-list factories.
     *
     * @param id Declared identifier.
     * @param value Default expression.
     * @returns Defaulted parameter/declaration node.
     */
    public static readonly nodeDefaultedParameter = (id: NodeIdentifier, value: StrictNodeExpr): NodeDefaultedParameter => {
        const result = AST.nodeOperation('=', id, value);
        if (!AST.isNodeDefaultedParameter(result)) {
            throw new TypeError('defaulted parameter has invalid node type.');
        }
        return result;
    };

    /**
     * Create an ignored return/assignment target node.
     */
    public static readonly nodeIgnoredTarget = (): NodeIgnoredTarget => ({
        type: '<~>',
        omitAnswer: true,
        omitOutput: false,
    });

    /**
     * Create first element of list node.
     * @param node First element of list node.
     * @returns A NodeList.
     */
    public static readonly nodeListFirst = (node?: NodeListElement): NodeList => {
        const result: NodeList = {
            type: 'LIST',
            list: node ? [node] : [],
            omitAnswer: false,
            omitOutput: false,
        };
        if (node) {
            result.list[0].parent = result;
        }
        return result;
    };

    /**
     * Append node to list node.
     * @param lnode NodeList.
     * @param node Element to append to list.
     * @returns NodeList with element appended.
     */
    public static readonly appendNodeList = (lnode: NodeList, node: NodeListElement): NodeList => {
        node.parent = lnode;
        lnode.list.push(node);
        return lnode;
    };

    /**
     *
     * @param list
     * @returns
     */
    public static readonly nodeList = (list: NodeListElement[]): NodeList => {
        const result: NodeList = {
            type: 'LIST',
            list,
            omitAnswer: false,
            omitOutput: false,
        };
        result.list.forEach((node) => (node.parent = result));
        return result;
    };

    /**
     * Create first row of a MultiArray.
     * @param row
     * @returns
     */
    public static readonly nodeFirstRow = (row: NodeList | null = null, iscell?: boolean): MultiArray<ExpressionBoundaryValue> =>
        row ? AST.firstRow<ExpressionBoundaryValue>(AST.factoryArrayElementList(row, 'array element '), iscell) : AST.emptyArray<ExpressionBoundaryValue>(iscell);

    public static readonly nodeArrayLiteral = (row: NodeList | null = null, iscell = false): NodeArrayLiteral =>
        ArrayLiteral.create(row ? AST.factoryExpressionList(row, 'array literal element ') : [], iscell);

    public static readonly appendArrayLiteralRow = (node: NodeArrayLiteral, row: NodeList | null = null): NodeArrayLiteral =>
        row ? ArrayLiteral.append(node, AST.factoryExpressionList(row, 'array literal element ')) : node;

    /**
     * Append row to MultiArray.
     * @param M
     * @param row
     * @returns
     */
    public static readonly nodeAppendRow = (M: MultiArray<ExpressionBoundaryValue>, row: NodeList | null = null): MultiArray<ExpressionBoundaryValue> =>
        row ? AST.appendRow<ExpressionBoundaryValue>(M, AST.factoryArrayElementList(row, 'array element ')) : M;

    /**
     *
     * @param left
     * @param right
     * @returns
     */
    public static readonly nodeIndirectRef = (left: StrictNodeExpr, right: string | StrictNodeExpr): NodeIndirectRef => {
        if (AST.isNodeIndirectRef(left)) {
            left.field.push(typeof right === 'string' ? right : AST.factoryExpression(right, 'indirect reference field'));
            if (typeof right !== 'string') {
                right.parent = left;
            }
            return left;
        } else {
            const result: NodeIndirectRef = {
                type: '.',
                obj: AST.factoryExpression(left, 'indirect reference object'),
                field: [typeof right === 'string' ? right : AST.factoryExpression(right, 'indirect reference field')],
                omitAnswer: false,
                omitOutput: false,
            };
            result.obj.parent = result;
            if (typeof right !== 'string') {
                right.parent = result;
            }
            return result;
        }
    };

    /**
     * Creates NodeReturnList (multiple assignment)
     * @param selector Left side selector function.
     * @param handler A handler that returns an object containing the length
     * of the multiple assignment and the values evaluated by the function in
     * a single execution. The `selector` function uses these values.
     * @returns Return list node.
     */
    public static readonly nodeReturnList = (selector: ReturnSelector, handler?: ReturnHandler): NodeReturnList => {
        return {
            type: 'RETLIST',
            selector,
            ...(typeof handler === 'undefined' ? { handler: (length: number) => ({ length }) } : typeof handler === 'function' ? { handler } : handler),
        };
    };

    /**
     * Create a return-list node that represents a comma-separated list.
     *
     * Runtime producers such as brace indexing, structure field expansion, and
     * built-ins like `deal` use this marker so callers can distinguish ordinary
     * lazy multi-output values from values that should expand across argument or
     * assignment positions.
     *
     * @param returnListLength Number of elements available in the comma-separated list.
     * @param selector Output selector for materialized handler results.
     * @param handler Optional materializer for requested output counts.
     * @returns Comma-separated lazy return-list node.
     */
    public static readonly nodeCommaSeparatedReturnList = (returnListLength: number, selector: ReturnSelector, handler?: ReturnHandler): NodeReturnList => {
        const result = AST.nodeReturnList(selector, handler);
        result.commaSeparated = true;
        result.returnListLength = returnListLength;
        return result;
    };

    /**
     * Create a return-list node with a fixed maximum output count.
     *
     * Many MATLAB/Octave built-ins return a lazy list whose values are only
     * computed after the caller-selected arity is known. This helper keeps the
     * standard "element number N undefined in return list" diagnostic in one
     * place for those bounded return lists.
     *
     * @param maxLength Maximum number of outputs supported by the list.
     * @param selector Output selector for valid indexes.
     * @param handler Optional materializer for valid output counts.
     * @param throwError Optional callback used to rethrow through interpreter diagnostics.
     * @returns Bounded lazy return-list node.
     */
    public static readonly nodeBoundedReturnList = (maxLength: number, selector: ReturnSelector, handler?: ReturnHandler, throwError?: ThrowError): NodeReturnList => {
        return AST.nodeReturnList(
            (evaluated: ReturnHandlerResult, index: number): StrictNodeExpr => {
                AST.throwErrorIfGreaterThanReturnList(maxLength, evaluated.length, throwError);
                return selector(evaluated, index);
            },
            (length: number): ReturnHandlerResult => {
                AST.throwErrorIfGreaterThanReturnList(maxLength, length, throwError);
                return handler ? handler(length) : { length };
            },
        );
    };

    /**
     * Ensures that the node is of type `NodeReturnList`.
     * @param node A `NodeExpr`
     * @returns A lazy return-list wrapper for `node`.
     */
    public static readonly ensureReturnList = (node: unknown): NodeReturnList => {
        const expression = AST.requireStrictNodeExpr(node, 'return-list value');
        if (AST.isNodeReturnList(expression)) {
            return expression;
        }
        const result = expression;
        return AST.nodeReturnList((evaluated: ReturnHandlerResult, index: number): StrictNodeExpr | never => {
            if (index === 0) {
                return result;
            } else {
                AST.throwErrorIfGreaterThanReturnList(1, index + 1);
            }
            throw new EvalError('unreachable return-list selector branch.');
        });
    };

    /**
     * Throws error if left hand side length of multiple assignment greater
     * than maximum length (to be used in ReturnSelector functions).
     * @param maxLength Maximum length of return list.
     * @param currentLength Requested length of return list.
     */
    public static readonly throwErrorIfGreaterThanReturnList = (maxLength: number, currentLength: number, throwError?: ThrowError): void | never => {
        if (currentLength > maxLength) {
            const message = `element number ${maxLength + 1} undefined in return list`;
            if (throwError) {
                throwError(message);
            }
            throw new EvalError(message);
        }
    };

    /**
     * Tests if it is a NodeReturnList and if so reduces it to its first
     * element.
     * @param value A node.
     * @returns Reduced node if `tree` is a NodeReturnList.
     */
    public static readonly reduceToFirstIfReturnList = (tree: NodeInput): NodeInput => {
        if (AST.isNodeReturnList(tree)) {
            const result = tree.selector(tree.handler(1), 0);
            result.parent = tree.parent;
            return result;
        } else {
            return tree;
        }
    };

    /**
     * Throw invalid call error if (optional) test is true.
     * @param name
     */
    public static readonly throwInvalidCallError = (name: string, test: boolean = true, throwError?: ThrowError): void | never => {
        if (test) {
            const message = `Invalid call to ${name}. Type 'help ${name}' to see correct usage.`;
            if (throwError) {
                throwError(message);
            }
            throw new SyntaxError(message);
        }
    };

    /**
     *
     * @param id
     * @param parameter_list
     * @param expression
     * @returns
     */
    public static readonly nodeFunctionHandle = (id: NodeIdentifier | null = null, parameter_list: NodeList | null = null, expression: StrictNodeExpr | null = null): FunctionHandle => {
        const parameters = parameter_list ? AST.factoryNodeList(parameter_list, AST.isNodeFunctionParameter, 'function handle parameter ') : [];
        const body = expression ? AST.factoryExpression(expression, 'function handle expression') : null;
        if (!id) {
            AST.assertAnonymousFunctionParameters(parameters);
            if (body) {
                AST.assertAnonymousFunctionExpression(body);
            }
        }
        const result = FunctionHandle.create(id ? id.id : undefined, parameters, body);
        result.parameter.forEach((node) => {
            node.parent = result;
        });
        if (result.expression) {
            result.expression.parent = result;
        }
        return result;
    };

    /**
     *
     * @param id
     * @param return_list
     * @param parameter_list
     * @param arguments_list
     * @param statements_list
     * @returns
     */
    public static readonly nodeFunctionDefinition = (
        id: NodeIdentifier,
        return_list: NodeList,
        parameter_list: NodeList,
        arguments_list: NodeList,
        statements_list: NodeList,
    ): NodeFunctionDefinition => {
        const returns = AST.factoryNodeList(return_list, AST.isNodeFunctionReturn, 'function return ');
        const parameters = AST.factoryNodeList(parameter_list, AST.isNodeFunctionParameter, 'function parameter ');
        const argumentsBlocks = AST.factoryNodeList(arguments_list, AST.isNodeArguments, 'function arguments block ');
        const statements = AST.factoryNodeList(statements_list, AST.isNodeProgramElement, 'function statement ');
        const result = {
            type: 'FCNDEF',
            id: id.id,
            mapper: parameters.length === 1 && returns.length === 1,
            ev: new Array(parameters.length).fill(true),
            func: null,
            return: return_list,
            parameter: parameter_list,
            arguments: arguments_list,
            statements: statements_list,
            omitAnswer: true,
            omitOutput: true,
        } as NodeFunctionDefinition;
        result.return.parent = result;
        result.parameter.parent = result;
        result.arguments.parent = result;
        result.statements.parent = result;
        returns.forEach((node) => (node.parent = result));
        parameters.forEach((node) => (node.parent = result));
        argumentsBlocks.forEach((node) => (node.parent = result));
        statements.forEach((node) => (node.parent = result));
        return result;
    };

    /**
     * Build a name-keyed view of class attributes while preserving duplicates.
     */
    private static readonly nodeClassAttributeTable = (attributes: NodeClassAttribute[]): ClassAttributeTable => {
        const table: ClassAttributeTable = {};
        for (const attribute of attributes) {
            table[attribute.id] ??= [];
            table[attribute.id].push(attribute);
        }
        return table;
    };

    /**
     * Select the member guard required by each concrete classdef section.
     */
    private static readonly nodeClassSectionMemberGuard = (kind: ClassSectionKind): ((node: NodeListElement) => node is NodeClassSectionMember) => {
        switch (kind) {
            case 'PROPERTIES':
                return AST.isNodeClassProperty;
            case 'METHODS':
                return AST.isNodeFunctionDefinition;
            case 'EVENTS':
                return AST.isNodeClassEvent;
            case 'ENUMERATION':
                return AST.isNodeClassEnumeration;
            default:
                return (_node: NodeListElement): _node is NodeClassSectionMember => false;
        }
    };

    /**
     * Create one `arguments` block declaration.
     *
     * @param name Identifier or name-value field target.
     * @param size Size declaration list.
     * @param cl Class declaration node.
     * @param functions Validator function list.
     * @param dflt Default expression.
     * @returns Argument validation node.
     */
    public static readonly nodeArgumentValidation = (
        name: NodeArgumentValidationName,
        size: NodeList,
        cl: NodeInput | null = null,
        functions: NodeList,
        dflt: StrictNodeExpr | null = null,
    ): NodeArgumentValidation => {
        const result = {
            type: 'ARGVALID',
            name: AST.factoryArgumentValidationName(name, 'argument validation name'),
            size: AST.factoryExpressionList(size, 'argument validation size '),
            class: AST.factoryArgumentClass(cl, 'argument validation class'),
            functions: AST.factoryExpressionList(functions, 'argument validation function '),
            default: dflt ? AST.factoryExpression(dflt, 'argument validation default') : null,
            omitAnswer: true,
            omitOutput: true,
        } as NodeArgumentValidation;
        result.name.parent = result;
        result.size.forEach((node) => {
            if (AST.isNodeBase(node)) {
                node.parent = result;
            }
        });
        if (result.class) {
            result.class.parent = result;
        }
        result.functions.forEach((node) => {
            if (AST.isNodeBase(node)) {
                node.parent = result;
            }
        });
        if (result.default) {
            result.default.parent = result;
        }
        return result;
    };

    /**
     * Create an `arguments` block.
     *
     * @param attribute Optional block attribute or attribute list (`Input`, `Output`, `Repeating`).
     * @param validationList Declaration list.
     * @returns Arguments block node.
     */
    public static readonly nodeArguments = (attribute: NodeIdentifier | NodeList | null, validationList: NodeList): NodeArguments => {
        const attributes = attribute ? (AST.isNodeList(attribute) ? AST.factoryNodeList(attribute, AST.isNodeIdentifier, 'arguments block attribute ') : [attribute]) : [];
        const result = {
            type: 'ARGS',
            attribute: attributes[0] ?? null,
            attributes,
            validation: AST.factoryNodeList(validationList, AST.isNodeArgumentValidation, 'arguments validation '),
            omitAnswer: true,
            omitOutput: true,
        } as NodeArguments;
        result.attributes.forEach((node) => (node.parent = result));
        result.validation.forEach((node) => (node.parent = result));
        return result;
    };

    /**
     * Create the first node for a `global` or `persistent` declaration list.
     */
    public static readonly nodeDeclarationFirst = (type: 'GLOBAL' | 'PERSIST'): NodeDeclaration => ({
        type,
        list: [],
        omitAnswer: true,
        omitOutput: true,
    });

    /**
     * Create a `return` statement node.
     */
    public static readonly nodeReturn = (): NodeReturn => ({
        type: 'RETURN',
        omitAnswer: true,
        omitOutput: true,
    });

    /**
     * Create a `break` statement node.
     */
    public static readonly nodeBreak = (): NodeBreak => ({
        type: 'BREAK',
        omitAnswer: true,
        omitOutput: true,
    });

    /**
     * Create a `continue` statement node.
     */
    public static readonly nodeContinue = (): NodeContinue => ({
        type: 'CONTINUE',
        omitAnswer: true,
        omitOutput: true,
    });

    /**
     * Normalize declaration list entries.
     *
     * Older generated parser code may append the parser context instead of
     * the AST node itself; in that case the actual node is stored in `.node`.
     *
     * @param declaration Declaration list entry.
     * @returns AST node for the declaration entry.
     */
    public static readonly getDeclarationNode = (declaration: NodeDeclarationElement | { node: NodeDeclarationElement }): NodeDeclarationElement =>
        'node' in declaration ? declaration.node : declaration;

    /**
     *
     * @param node
     * @param declaration
     * @returns
     */
    public static readonly nodeAppendDeclaration = (node: NodeDeclaration, declaration: NodeDeclarationElement | { node: NodeDeclarationElement }): NodeDeclaration => {
        const declarationNode = AST.getDeclarationNode(declaration);
        if (!AST.isNodeDeclarationElement(declarationNode)) {
            throw new TypeError('declaration entry has invalid node type.');
        }
        declarationNode.parent = node;
        node.list.push(declarationNode);
        return node;
    };

    /**
     * Create a bare MATLAB-style `import` query node.
     *
     * @returns Import node with no declared names.
     */
    public static readonly nodeImport = (): NodeImport => ({ type: 'IMPORT', imports: [] }) as NodeImport;

    /**
     * Create the first node for a MATLAB-style `import` declaration.
     *
     * @param importName Fully qualified class/package name, optionally ending in `.*`.
     * @returns Import declaration node.
     */
    public static readonly nodeImportFirst = (importName: NodeIdentifier): NodeImport => {
        const node = AST.nodeImport();
        node.omitAnswer = true;
        node.omitOutput = true;
        return AST.nodeAppendImport(node, importName);
    };

    /**
     * Append one fully qualified import name to an `import` declaration.
     *
     * @param node Import declaration to extend.
     * @param importName Fully qualified class/package name.
     * @returns The same import declaration node.
     */
    public static readonly nodeAppendImport = (node: NodeImport, importName: NodeIdentifier): NodeImport => {
        importName.parent = node;
        importName.index = node.imports.length;
        node.imports.push(importName);
        return node;
    };

    /**
     *
     * @param expression
     * @param then
     * @returns
     */
    public static readonly nodeIfBegin = (expression: StrictNodeExpr, then: NodeList): NodeIf => {
        AST.factoryProgramElementList(then, 'if body ');
        const result = {
            type: 'IF',
            expression: [AST.factoryExpression(expression, 'if condition')],
            then: [then],
            else: null,
            omitAnswer: true,
            omitOutput: true,
        } as NodeIf;
        result.expression[0].parent = result;
        result.then[0].parent = result;
        return result;
    };

    /**
     *
     * @param nodeIf
     * @param nodeElse
     * @returns
     */
    public static readonly nodeIfAppendElse = (nodeIf: NodeIf, nodeElse: NodeElse): NodeIf => {
        AST.factoryProgramElementList(nodeElse.else, 'else body ');
        nodeIf.else = nodeElse.else;
        nodeIf.else.parent = nodeIf;
        return nodeIf;
    };

    /**
     *
     * @param nodeIf
     * @param nodeElseIf
     * @returns
     */
    public static readonly nodeIfAppendElseIf = (nodeIf: NodeIf, nodeElseIf: NodeElseIf): NodeIf => {
        AST.factoryProgramElementList(nodeElseIf.then, 'elseif body ');
        nodeElseIf.expression.parent = nodeIf;
        nodeIf.expression.push(nodeElseIf.expression);
        nodeElseIf.then.parent = nodeIf;
        nodeIf.then.push(nodeElseIf.then);
        return nodeIf;
    };

    /**
     *
     * @param expression
     * @param then
     * @returns
     */
    public static readonly nodeElseIf = (expression: StrictNodeExpr, then: NodeList): NodeElseIf => {
        AST.factoryProgramElementList(then, 'elseif body ');
        const result: NodeElseIf = {
            type: 'ELSEIF',
            expression: AST.factoryExpression(expression, 'elseif condition'),
            then,
            omitAnswer: true,
            omitOutput: true,
        };
        result.expression.parent = result;
        result.then.parent = result;
        return result;
    };

    /**
     *
     * @param elseStmt
     * @returns
     */
    public static readonly nodeElse = (elseStmt: NodeList): NodeElse => {
        AST.factoryProgramElementList(elseStmt, 'else body ');
        const result: NodeElse = {
            type: 'ELSE',
            else: elseStmt,
            omitAnswer: true,
            omitOutput: true,
        };
        result.else.parent = result;
        return result;
    };

    /**
     * Create a `switch` statement node.
     */
    public static readonly nodeSwitch = (expression: StrictNodeExpr, cases: NodeList, otherwise: NodeList | null = null): NodeSwitch => {
        if (otherwise) {
            AST.factoryProgramElementList(otherwise, 'otherwise body ');
        }
        const result = {
            type: 'SWITCH',
            expression: AST.factoryExpression(expression, 'switch expression'),
            cases: AST.factoryNodeList(cases, AST.isNodeSwitchCase, 'switch case '),
            otherwise,
            omitAnswer: true,
            omitOutput: true,
        } as NodeSwitch;
        result.expression.parent = result;
        result.cases.forEach((node) => (node.parent = result));
        if (result.otherwise) {
            result.otherwise.parent = result;
        }
        return result;
    };

    /**
     * Create a `case` clause node.
     */
    public static readonly nodeSwitchCase = (expression: StrictNodeExpr, then: NodeList): NodeSwitchCase => {
        AST.factoryProgramElementList(then, 'case body ');
        const result = {
            type: 'CASE',
            expression: AST.factoryExpression(expression, 'case expression'),
            then,
            omitAnswer: true,
            omitOutput: true,
        } as NodeSwitchCase;
        result.expression.parent = result;
        result.then.parent = result;
        return result;
    };

    /**
     * Create a `while` statement node.
     */
    public static readonly nodeWhile = (expression: StrictNodeExpr, body: NodeList): NodeWhile => {
        AST.factoryProgramElementList(body, 'while body ');
        const result = {
            type: 'WHILE',
            expression: AST.factoryExpression(expression, 'while condition'),
            body,
            omitAnswer: true,
            omitOutput: true,
        } as NodeWhile;
        result.expression.parent = result;
        result.body.parent = result;
        return result;
    };

    /**
     * Create a `do ... until` statement node.
     */
    public static readonly nodeDoUntil = (body: NodeList, expression: StrictNodeExpr): NodeDoUntil => {
        AST.factoryProgramElementList(body, 'do body ');
        const result = {
            type: 'DO_UNTIL',
            body,
            expression: AST.factoryExpression(expression, 'until condition'),
            omitAnswer: true,
            omitOutput: true,
        } as NodeDoUntil;
        result.body.parent = result;
        result.expression.parent = result;
        return result;
    };

    /**
     * Create a `for` statement node.
     */
    public static readonly nodeFor = (
        target: NodeAssignmentTarget,
        expression: StrictNodeExpr,
        body: NodeList,
        parallel: boolean = false,
        workers: StrictNodeExpr | null = null,
    ): NodeFor => {
        AST.factoryProgramElementList(body, 'for body ');
        const result = {
            type: 'FOR',
            target: AST.factoryAssignmentTarget(target, 'for target'),
            expression: AST.factoryExpression(expression, 'for expression'),
            workers: workers ? AST.factoryExpression(workers, 'for workers') : null,
            body,
            parallel,
            omitAnswer: true,
            omitOutput: true,
        } as NodeFor;
        result.target.parent = result;
        result.expression.parent = result;
        if (result.workers) {
            result.workers.parent = result;
        }
        result.body.parent = result;
        return result;
    };

    /**
     * Create an `spmd` statement node.
     */
    public static readonly nodeSpmd = (body: NodeList, workers: NodeList | null = null): NodeSpmd => {
        AST.factoryProgramElementList(body, 'spmd body ');
        AST.factoryExpressionList(workers, 'spmd worker ');
        const result = {
            type: 'SPMD',
            workers,
            body,
            omitAnswer: true,
            omitOutput: true,
        } as NodeSpmd;
        if (result.workers) {
            result.workers.parent = result;
        }
        result.body.parent = result;
        return result;
    };

    /**
     * Create a `try ... catch` statement node.
     */
    public static readonly nodeTry = (body: NodeList, catchBody: NodeList | null = null, catchIdentifier: NodeIdentifier | null = null): NodeTry => {
        AST.factoryProgramElementList(body, 'try body ');
        if (catchBody) {
            AST.factoryProgramElementList(catchBody, 'catch body ');
        }
        const result = {
            type: 'TRY',
            body,
            catchIdentifier,
            catchBody,
            omitAnswer: true,
            omitOutput: true,
        } as NodeTry;
        result.body.parent = result;
        if (result.catchIdentifier) {
            result.catchIdentifier.parent = result;
        }
        if (result.catchBody) {
            result.catchBody.parent = result;
        }
        return result;
    };

    /**
     * Create an `unwind_protect ... unwind_protect_cleanup` statement node.
     */
    public static readonly nodeUnwindProtect = (body: NodeList, cleanup: NodeList): NodeUnwindProtect => {
        AST.factoryProgramElementList(body, 'unwind_protect body ');
        AST.factoryProgramElementList(cleanup, 'unwind_protect cleanup ');
        const result = {
            type: 'UNWIND_PROTECT',
            body,
            cleanup,
            omitAnswer: true,
            omitOutput: true,
        } as NodeUnwindProtect;
        result.body.parent = result;
        result.cleanup.parent = result;
        return result;
    };

    /**
     * Create a minimal `classdef` node.
     */
    public static readonly nodeClassDef = (
        id: NodeIdentifier,
        sections: NodeList,
        attributes: NodeList = AST.nodeListFirst(),
        superclasses: NodeList = AST.nodeListFirst(),
    ): NodeClassDef => {
        const result = {
            type: 'CLASSDEF',
            id: id.id,
            attributes: AST.factoryNodeList(attributes, AST.isNodeClassAttribute, 'class attribute '),
            attributeTable: {},
            superclasses: AST.factoryNodeList(superclasses, AST.isNodeIdentifier, 'superclass '),
            sections: AST.factoryNodeList(sections, AST.isNodeClassSection, 'class section '),
            omitAnswer: true,
            omitOutput: true,
        } as NodeClassDef;
        result.attributeTable = AST.nodeClassAttributeTable(result.attributes);
        result.attributes.forEach((node) => (node.parent = result));
        result.superclasses.forEach((node) => (node.parent = result));
        result.sections.forEach((node) => (node.parent = result));
        return result;
    };

    /**
     * Create a `properties` or `methods` section.
     */
    public static readonly nodeClassSection = (kind: ClassSectionKind, members: NodeList, attributes: NodeList = AST.nodeListFirst()): NodeClassSection => {
        const sectionMembers = AST.factoryNodeList(members, AST.nodeClassSectionMemberGuard(kind), `${kind.toLowerCase()} member `);
        const result = {
            type: 'CLASS_SECTION',
            kind,
            attributes: AST.factoryNodeList(attributes, AST.isNodeClassAttribute, 'class section attribute '),
            attributeTable: {},
            members,
            omitAnswer: true,
            omitOutput: true,
        } as NodeClassSection;
        result.attributeTable = AST.nodeClassAttributeTable(result.attributes);
        result.attributes.forEach((node) => (node.parent = result));
        result.members.parent = result;
        sectionMembers.forEach((node) => (node.parent = result));
        return result;
    };

    /**
     * Create a simple class property declaration.
     */
    public static readonly nodeClassProperty = (
        id: NodeIdentifier,
        sizeOrDefaultValue: NodeList | StrictNodeExpr | null = AST.nodeListFirst(),
        cl: NodeInput | null = null,
        functions: NodeList = AST.nodeListFirst(),
        defaultValue: StrictNodeExpr | null = null,
    ): NodeClassProperty => {
        const legacyDefaultValue = sizeOrDefaultValue && sizeOrDefaultValue.type !== 'LIST' ? AST.factoryExpression(sizeOrDefaultValue, 'argument validation default') : null;
        const size = AST.isNodeList(sizeOrDefaultValue) ? sizeOrDefaultValue : AST.nodeListFirst();
        const validation = AST.nodeArgumentValidation(id, size, cl, functions, legacyDefaultValue ?? defaultValue);
        const result = {
            type: 'CLASS_PROPERTY',
            id: id.id,
            validation,
            name: id,
            size: validation.size,
            class: validation.class,
            functions: validation.functions,
            defaultValue: validation.default,
            omitAnswer: true,
            omitOutput: true,
        } as NodeClassProperty;
        result.validation.parent = result;
        return result;
    };

    /**
     * Create a simple class event declaration.
     */
    public static readonly nodeClassEvent = (id: NodeIdentifier): NodeClassEvent => ({
        type: 'CLASS_EVENT',
        id: id.id,
        omitAnswer: true,
        omitOutput: true,
    });

    /**
     * Create a class enumeration declaration.
     */
    public static readonly nodeClassEnumeration = (id: NodeIdentifier, args: NodeList = AST.nodeListFirst()): NodeClassEnumeration => {
        const result = {
            type: 'CLASS_ENUMERATION',
            id: id.id,
            args: AST.factoryExpressionList(args, 'enumeration argument '),
            omitAnswer: true,
            omitOutput: true,
        } as NodeClassEnumeration;
        result.args.forEach((node) => {
            if (AST.isNodeBase(node)) {
                node.parent = result;
            }
        });
        return result;
    };

    /**
     * Create a class attribute declaration.
     */
    public static readonly nodeClassAttribute = (id: NodeIdentifier, value: StrictNodeExpr | null = null): NodeClassAttribute => {
        const result = {
            type: 'CLASS_ATTRIBUTE',
            id: id.id,
            value: value ? AST.factoryExpression(value, 'class attribute value') : null,
            omitAnswer: true,
            omitOutput: true,
        } as NodeClassAttribute;
        if (result.value) {
            result.value.parent = result;
        }
        return result;
    };
}

export type {
    OperatorType,
    AssignmentOperatorType,
    BinaryExpressionOperatorType,
    BinaryOperatorType,
    PrefixOperatorType,
    PostfixOperatorType,
    IndexingDelimiterType,
    NodeType,
    AliasNameTable,
    NodeBase,
    NodeInput,
    NodeProgramElement,
    NodeStatement,
    NodeClassMember,
    NodeClassSectionMember,
    NodeListElement,
    RuntimeExpressionValue,
    StrictNodeExpr,
    ExpressionBoundaryValue,
    NodeExpr,
    NodeReserved,
    NodeLiteral,
    NodeArrayLiteral,
    NodeIdentifier,
    NodeCmdWList,
    NodeIndexExpr,
    NodeSuperclassConstructor,
    NodeMetaClass,
    NodeRange,
    NodeColon,
    NodeEndRange,
    NodeOperation,
    UnaryOperation,
    PrefixUnaryOperation,
    PostfixUnaryOperation,
    UnaryOperationR,
    UnaryOperationL,
    BinaryExpressionOperation,
    AssignmentOperation,
    BinaryOperation,
    NodeIgnoredTarget,
    NodeFunctionReturn,
    NodeDeclarationElement,
    NodeArgumentValidationName,
    NodeArgumentClass,
    NodeFunctionParameter,
    NodeDefaultedParameter,
    NodeAssignmentTarget,
    NodeList,
    NodeIndirectRef,
    ReturnHandlerResult,
    ReturnHandler,
    ReturnSelector,
    NodeReturnList,
    NodeFunction,
    NodeFunctionDefinition,
    BuiltInFunctionParameterValidator,
    BuiltInFunctionParameter,
    BuiltInFunctionInputSignature,
    BuiltInFunctionSignature,
    BuiltInFunctionImplementation,
    FunctionSignatureEntry,
    NodeBuiltInFunction,
    BuiltInFunctionTable,
    FunctionTable,
    NameEntry,
    NameTable,
    UndefinedReferenceTable,
    CommandWordListFunction,
    CommandWordListEntry,
    CommandWordListTable,
    NodeArgumentValidation,
    NodeArguments,
    NodeDeclaration,
    NodeImport,
    NodeReturn,
    NodeBreak,
    NodeContinue,
    NodeIf,
    NodeElseIf,
    NodeElse,
    NodeSwitch,
    NodeSwitchCase,
    NodeWhile,
    NodeDoUntil,
    NodeFor,
    NodeSpmd,
    NodeTry,
    NodeUnwindProtect,
    ClassSectionKind,
    ClassAttributeTable,
    NodeClassDef,
    NodeClassSection,
    NodeClassProperty,
    NodeClassEvent,
    NodeClassEnumeration,
    NodeClassAttribute,
};
export { AST };
export default { AST };
