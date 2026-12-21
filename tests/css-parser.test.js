import test from 'node:test';
import assert from 'node:assert/strict';
import { CSSLexer } from '../codes/lexers/css.js';
import { CSSParser } from '../codes/parsers/css.js';

function getDeclarations(ast) {
  const declarations = [];
  const visit = node => {
    if (node.type === 'Declaration') declarations.push(node);
    for (const child of node.children ?? []) visit(child);
    for (const declaration of node.declarations ?? []) visit(declaration);
  };
  visit(ast);
  return declarations;
}

test('CSS declaration values expose nested component-value AST nodes', () => {
  const source = 'a { background: url("./img.png") center / calc(100% - 2px); }';
  const { ast, diagnostics } = CSSParser.parse(CSSLexer.tokenize(source), source);
  const [declaration] = getDeclarations(ast);

  assert.equal(diagnostics.length, 0);
  assert.equal(declaration.value, 'url("./img.png") center / calc(100% - 2px)');
  assert.equal(declaration.valueAst.type, 'ComponentValueList');

  const [url, whitespace, center] = declaration.valueAst.children;
  assert.equal(url.type, 'Function');
  assert.equal(url.name, 'url');
  assert.equal(url.children[0].type, 'String');
  assert.equal(url.children[0].value, './img.png');
  assert.equal(whitespace.type, 'Whitespace');
  assert.equal(center.type, 'Ident');

  const calc = declaration.valueAst.children.find(node => node.type === 'Function' && node.name === 'calc');
  assert.ok(calc);
  assert.ok(calc.children.some(node => node.type === 'Percentage'));
  assert.ok(calc.children.some(node => node.type === 'Dimension'));
  assert.ok(calc.children.some(node => node.type === 'Delim' && node.value === '-'));
});

test('CSS value AST nodes preserve absolute source ranges and raw text', () => {
  const source = 'a { color: rgb(1, 2, 3); }';
  const { ast } = CSSParser.parse(CSSLexer.tokenize(source), source);
  const [declaration] = getDeclarations(ast);
  const fn = declaration.valueAst.children[0];

  assert.equal(source.slice(fn.start, fn.end), fn.raw);
  assert.equal(fn.raw, 'rgb(1, 2, 3)');
  assert.equal(fn.start, declaration.valueStart);
  assert.equal(fn.end, declaration.valueEnd);
});

test('CSS value AST marks an unclosed function', () => {
  const source = 'a { background: url("image.png"; }';
  const { ast } = CSSParser.parse(CSSLexer.tokenize(source), source);
  const [declaration] = getDeclarations(ast);
  const fn = declaration.valueAst.children[0];

  assert.equal(fn.type, 'Function');
  assert.equal(fn.closed, false);
});
