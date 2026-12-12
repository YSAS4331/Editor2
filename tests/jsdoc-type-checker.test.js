import test from 'node:test';
import assert from 'node:assert/strict';
import {
  checkJSDocTypes,
  hasTypeCheckDirective
} from '../codes/extensions/jsdoc/type-checker.js';

const identifier = (name, start, end) => ({ type: 'Identifier', name, start, end });
const literal = (value, start, end) => ({ type: 'Literal', value, start, end });
const named = name => ({ kind: 'name', name });
const typedVariable = ({ name = 'value', type = 'boolean', initializer, start = 40 } = {}) => {
  const id = identifier(name, start, start + name.length);
  const declaration = {
    type: 'VariableDeclarator',
    id,
    init: initializer,
    start: id.start,
    end: initializer.end
  };
  const association = {
    target: declaration,
    doc: { tags: [{ name: 'type', type: typeof type === 'string' ? named(type) : type }] }
  };
  return { id, declaration, association };
};

const check = (association, initializer, options = {}) => checkJSDocTypes(
  '// @ts-check\n',
  options.ast ?? { type: 'Program', body: [] },
  [association],
  options.symbols ?? [],
  options.typedefs ?? new Map()
);

test('type checking directives follow ts-check and ts-nocheck precedence', () => {
  assert.equal(hasTypeCheckDirective('// @ts-check\nlet value;'), true);
  assert.equal(hasTypeCheckDirective('/* @ts-check */\nlet value;'), true);
  assert.equal(hasTypeCheckDirective('// @ts-check\n// @ts-nocheck\nlet value;'), false);
  assert.equal(hasTypeCheckDirective('let value; // @ts-check'), false);
});

test('checks multiple primitive categories without depending on one type pair', () => {
  const cases = [
    ['boolean', literal(12, 70, 72)],
    ['number', { ...literal(12, 70, 73), bigint: '12' }],
    ['string', literal(false, 70, 75)],
    ['Array', { type: 'ObjectExpression', properties: [], start: 70, end: 72 }],
    ['Function', literal('text', 70, 76)]
  ];

  for (const [expectedType, initializer] of cases) {
    const { association } = typedVariable({ type: expectedType, initializer });
    const diagnostics = check(association, initializer);
    assert.equal(diagnostics.length, 1, expectedType);
    assert.equal(diagnostics[0].code, 'jsdoc-type-mismatch');
    assert.equal(diagnostics[0].start, initializer.start);
    assert.equal(diagnostics[0].end, initializer.end);
  }
});

test('accepts compatible union members and does not check without a directive', () => {
  const initializer = literal(true, 70, 74);
  const { association } = typedVariable({ type: 'boolean', initializer });
  association.doc.tags[0].type = {
    kind: 'union',
    types: [named('string'), named('boolean')]
  };
  assert.equal(check(association, initializer).length, 0);
  assert.equal(checkJSDocTypes('/* no directive */\n', { type: 'Program' }, [association]).length, 0);
});

test('checks later writes against the same lexical symbol', () => {
  const initializer = literal(true, 70, 74);
  const { id, association } = typedVariable({ type: 'boolean', initializer });
  const left = identifier('value', 100, 105);
  const right = literal('wrong', 108, 115);
  const assignment = {
    type: 'AssignmentExpression',
    operator: '=',
    left,
    right,
    start: left.start,
    end: right.end
  };
  const ast = {
    type: 'Program',
    body: [{ type: 'ExpressionStatement', expression: assignment, start: 100, end: 116 }]
  };
  const symbols = [{ declaration: id, writes: [left] }];
  const diagnostics = check(association, initializer, { ast, symbols });
  assert.equal(diagnostics.length, 1);
  assert.equal(diagnostics[0].start, right.start);
});

test('checks generic array element types', () => {
  const initializer = {
    type: 'ArrayExpression',
    elements: [literal(1, 70, 71), literal('bad', 73, 78)],
    start: 69,
    end: 79
  };
  const type = { kind: 'name', name: 'Array', arguments: [named('number')] };
  const { association } = typedVariable({ type, initializer });
  assert.equal(check(association, initializer).length, 1);
});

test('resolves JSDoc typedef object properties without assuming an unknown name', () => {
  const initializer = {
    type: 'ObjectExpression',
    properties: [
      { type: 'Property', key: identifier('id', 70, 72), value: literal('wrong', 74, 81) }
    ],
    start: 69,
    end: 82
  };
  const { association } = typedVariable({ type: 'User', initializer });
  const typedefs = new Map([['User', {
    name: 'User',
    type: named('Object'),
    properties: [{ name: 'id', type: named('number'), optional: false }]
  }]]);
  const diagnostics = check(association, initializer, { typedefs });
  assert.equal(diagnostics.length, 1);
  assert.match(diagnostics[0].message, /User/);
});

test('unresolved external names remain unknown rather than producing false positives', () => {
  const initializer = literal('value', 70, 77);
  const { association } = typedVariable({ type: 'ExternalModel', initializer });
  assert.equal(check(association, initializer).length, 0);
});


test('checks documented function arguments and return values', () => {
  const parameterTag = { name: 'param', namePath: 'a', type: named('number') };
  const returnTag = { name: 'returns', type: named('number') };
  const functionNode = {
    type: 'FunctionDeclaration',
    id: identifier('add', 30, 33),
    params: [identifier('a', 34, 35)],
    body: {
      type: 'BlockStatement',
      body: [{
        type: 'ReturnStatement',
        argument: literal('wrong', 60, 67),
        start: 53,
        end: 68
      }]
    },
    start: 30,
    end: 69
  };
  const badArgument = literal('wrong', 100, 107);
  const call = {
    type: 'CallExpression',
    callee: identifier('add', 95, 98),
    arguments: [badArgument],
    start: 95,
    end: 108
  };
  const ast = {
    type: 'Program',
    body: [functionNode, {
      type: 'ExpressionStatement',
      expression: call,
      start: 95,
      end: 109
    }]
  };
  const association = {
    name: 'add',
    target: functionNode,
    doc: { tags: [parameterTag, returnTag] }
  };
  const diagnostics = checkJSDocTypes('// @ts-check\\n', ast, [association]);
  assert.equal(diagnostics.length, 2);
  assert.deepEqual(diagnostics.map(item => [item.start, item.end]), [
    [60, 67],
    [100, 107]
  ]);
});
