import test from 'node:test';
import assert from 'node:assert/strict';

import {
  Document, Edit, History, Position, Range, Rope, Selection, Transaction
} from '../codes/core/index.js';

test('Rope preserves old versions and supports edits', () => {
  const original = new Rope('hello world');
  const inserted = original.insert(6, 'wide ');
  const replaced = inserted.replace(6, 10, 'new');
  assert.equal(original.getText(), 'hello world');
  assert.equal(inserted.getText(), 'hello wide world');
  assert.equal(replaced.getText(), 'hello new world');
  assert.equal(replaced.delete(5, 9).getText(), 'hello world');
});

test('Rope handles large text and line metadata', () => {
  const value = ('abc\n'.repeat(900)) + 'end';
  const rope = new Rope(value);
  assert.equal(rope.length, value.length);
  assert.equal(rope.lineCount, 901);
  assert.equal(rope.getLineStart(900), 3600);
  assert.equal(rope.getLineNumberAt(3601), 900);
  assert.equal(rope.getText(3598, 3604), 'c\nabc');
});

test('Document maps UTF-16 positions and CRLF lines', () => {
  const document = new Document('A😀B\r\nnext');
  assert.equal(document.length, 10);
  assert.deepEqual(document.getPositionAt(3).toJSON(), { line: 0, character: 3 });
  assert.equal(document.getOffsetAt(new Position(1, 2)), 8);
  assert.equal(document.getLine(0), 'A😀B');
  assert.equal(document.getLine(1), 'next');
});

test('Document applies a batch atomically and emits one event', () => {
  const document = new Document('abcdef');
  const events = [];
  document.onDidChange(event => events.push(event));
  document.applyEdits([
    { range: [1, 2], text: 'XX' },
    { range: [4, 6], text: '!' }
  ]);
  assert.equal(document.getText(), 'aXXcd!');
  assert.equal(events.length, 1);
  assert.equal(events[0].changes.length, 2);
  assert.equal(document.version, 1);
});

test('Document rejects overlapping edits without partial mutation', () => {
  const document = new Document('abcdef');
  assert.throws(() => document.applyEdits([
    { range: [1, 4], text: 'x' },
    { range: [3, 5], text: 'y' }
  ]), /overlap/i);
  assert.equal(document.getText(), 'abcdef');
  assert.equal(document.version, 0);
});

test('Edit supports offset and Position insertions', () => {
  const document = new Document('ab\ncd');
  document.applyEdits([
    Edit.insert(1, 'X'),
    Edit.insert(new Position(1, 1), 'Y')
  ]);
  assert.equal(document.getText(), 'aXb\ncYd');
});

test('Transaction commits once and rollback does not mutate', () => {
  const document = new Document('abcdef');
  const events = [];
  document.onDidChange(event => events.push(event));
  new Transaction(document)
    .insert(1, 'X')
    .replace([3, 4], 'Y')
    .commit();
  assert.equal(document.getText(), 'aXbcYef');
  assert.equal(events.length, 1);

  const transaction = new Transaction(document).insert(0, '!');
  transaction.rollback();
  assert.equal(document.getText(), 'aXbcYef');
  assert.equal(transaction.state, 'rolledback');
  assert.throws(() => transaction.commit(), /already/i);
});

test('History correctly undoes and redoes multi-edit transactions', () => {
  const document = new Document('abcdef');
  const history = new History(document);
  new Transaction(document)
    .replace([1, 2], 'XYZ')
    .replace([4, 6], '!')
    .commit();
  assert.equal(document.getText(), 'aXYZcd!');
  assert.equal(history.undo(), true);
  assert.equal(document.getText(), 'abcdef');
  assert.equal(history.redo(), true);
  assert.equal(document.getText(), 'aXYZcd!');
  history.dispose();
});

test('Position, Range and Selection retain immutable semantics', () => {
  const start = new Position(0, 1);
  const end = new Position(0, 4);
  const range = new Range(start, end);
  const selection = new Selection(end, start);
  assert.equal(range.contains(new Position(0, 2)), true);
  assert.equal(range.contains(end), false);
  assert.equal(selection.direction, 'backward');
  assert.deepEqual(selection.range.toJSON(), range.toJSON());
});
