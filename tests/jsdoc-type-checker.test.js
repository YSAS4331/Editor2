import test from 'node:test';
import assert from 'node:assert/strict';
import {
  checkJSDocTypes,
  hasTypeCheckDirective
} from '../codes/extensions/jsdoc/type-checker.js';

const identifier = (name, start, end) => ({ type: 'Identifier', name, start, end });
const literal = (value, start, end) => ({ type: 'Literal', value, start, end });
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
    doc: { tags: [{ name: 'type', type: { kind: 'name', name: type } }] }
  };
  return { id, declaration, association };
};

test('type checking directives follow ts-check and ts-nocheck precedence', () => {
  assert.equal(hasTypeCheckDirective('// @ts-check\nlet value;'), true);
  assert.equal(hasTypeCheckDirective('/* @ts-check */\nlet value;'), true);
  assert.equal(hasTypeCheckDirective('// @ts-check\n// @ts-nocheck\nlet value;'), false);
  assert.equal(hasTypeCheckDirective('let value; // @ts-check'), false);
});

test('checks inferred literal categories without relying on one primitive pair', () => {
  const cases = [
    ['boolean', literal(12, 70, 72)],
    ['bigint', literal('12n', 70, 73)],
    ['string', literal(false, 70, 75)],
    ['Array', { type: 'ObjectExpression', properties: [], start: 70, end: 72 }]
  ];

  for (const [expectedType, initializer] of cases) {
    const { association } = typedVariable({ type: expectedType, initializer });
    const ast = { type: 'Program', body: [] };
    const diagnostics = checkJSDocTypes(
      '// @ts-check\n', ast, [association]
    );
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
    types: [
      { kind: 'name', name: 'string' },
      { kind: 'name', name: 'boolean' }
    ]
  };
  const ast = { type: 'Program', body: [] };
  assert.equal(checkJSDocTypes('// @ts-check\n', ast, [association]).length, 0);
  assert.equal(checkJSDocTypes('/* no directive */\n', ast, [association]).length, 0);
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
  const symbols = [{
    declaration: id,
    writes: [left]
  }];
  const diagnostics = checkJSDocTypes('// @ts-check\n', ast, [association], symbols);
  assert.equal(diagnostics.length, 1);
  assert.equal(diagnostics[0].start, right.start);
});
