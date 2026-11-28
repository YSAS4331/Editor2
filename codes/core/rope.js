const CHUNK_SIZE = 1024;

function leaf(text) {
  return text ? {
    text,
    left: null,
    right: null,
    length: text.length,
    lineBreaks: countLineBreaks(text),
    height: 1
  } : null;
}

function countLineBreaks(text) {
  let count = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) count++;
  }
  return count;
}

function height(node) {
  return node?.height ?? 0;
}

function branch(left, right) {
  if (!left) return right;
  if (!right) return left;

  return {
    text: null,
    left,
    right,
    length: left.length + right.length,
    lineBreaks: left.lineBreaks + right.lineBreaks,
    height: Math.max(height(left), height(right)) + 1
  };
}

function balance(node) {
  if (!node || node.text !== null) return node;

  const difference = height(node.left) - height(node.right);

  if (difference > 1) {
    const left = node.left;
    if (height(left.left) < height(left.right)) {
      const pivot = left.right;
      return branch(
        branch(left.left, pivot.left),
        branch(pivot.right, node.right)
      );
    }
    return branch(left.left, branch(left.right, node.right));
  }

  if (difference < -1) {
    const right = node.right;
    if (height(right.right) < height(right.left)) {
      const pivot = right.left;
      return branch(
        branch(node.left, pivot.left),
        branch(pivot.right, right.right)
      );
    }
    return branch(branch(node.left, right.left), right.right);
  }

  return node;
}

function join(left, right) {
  if (!left) return right;
  if (!right) return left;

  if (left.text !== null && right.text !== null &&
      left.length + right.length <= CHUNK_SIZE) {
    return leaf(left.text + right.text);
  }

  if (height(left) > height(right) + 1) {
    return balance(branch(left.left, join(left.right, right)));
  }
  if (height(right) > height(left) + 1) {
    return balance(branch(join(left, right.left), right.right));
  }
  return branch(left, right);
}

function split(node, offset) {
  if (!node) return [null, null];
  if (offset <= 0) return [null, node];
  if (offset >= node.length) return [node, null];

  if (node.text !== null) {
    return [
      leaf(node.text.slice(0, offset)),
      leaf(node.text.slice(offset))
    ];
  }

  const leftLength = node.left.length;
  if (offset < leftLength) {
    const [before, after] = split(node.left, offset);
    return [before, join(after, node.right)];
  }
  if (offset > leftLength) {
    const [before, after] = split(node.right, offset - leftLength);
    return [join(node.left, before), after];
  }
  return [node.left, node.right];
}

function fromString(value) {
  if (!value) return null;

  const chunks = [];
  for (let i = 0; i < value.length; i += CHUNK_SIZE) {
    chunks.push(leaf(value.slice(i, i + CHUNK_SIZE)));
  }

  function build(start, end) {
    if (end - start === 1) return chunks[start];
    const middle = start + Math.floor((end - start) / 2);
    return branch(build(start, middle), build(middle, end));
  }

  return build(0, chunks.length);
}

function appendText(node, output) {
  if (!node) return;
  if (node.text !== null) {
    output.push(node.text);
    return;
  }
  appendText(node.left, output);
  appendText(node.right, output);
}

function getText(node, start, end, output) {
  if (!node || start >= end) return;
  if (start === 0 && end === node.length) {
    appendText(node, output);
    return;
  }
  if (node.text !== null) {
    output.push(node.text.slice(start, end));
    return;
  }

  const leftLength = node.left.length;
  if (start < leftLength) {
    getText(node.left, start, Math.min(end, leftLength), output);
  }
  if (end > leftLength) {
    getText(node.right, Math.max(0, start - leftLength), end - leftLength, output);
  }
}

function countBreaksBefore(node, offset) {
  if (!node || offset <= 0) return 0;
  if (offset >= node.length) return node.lineBreaks;
  if (node.text !== null) return countLineBreaks(node.text.slice(0, offset));

  const leftLength = node.left.length;
  if (offset <= leftLength) return countBreaksBefore(node.left, offset);
  return node.left.lineBreaks +
    countBreaksBefore(node.right, offset - leftLength);
}

function findLineStart(node, line) {
  if (!node || line <= 0) return 0;
  if (line > node.lineBreaks) return node.length;

  if (node.text !== null) {
    let seen = 0;
    for (let i = 0; i < node.text.length; i++) {
      if (node.text.charCodeAt(i) === 10 && ++seen === line) return i + 1;
    }
    return node.length;
  }

  if (line <= node.left.lineBreaks) {
    return findLineStart(node.left, line);
  }
  return node.left.length +
    findLineStart(node.right, line - node.left.lineBreaks);
}

/**
 * Persistent AVL-style rope. Public offsets are UTF-16 code units.
 * Mutations return new Rope instances and leave the previous instance intact.
 */
export class Rope {
  #root;

  constructor(value = '', root = undefined) {
    this.#root = root === undefined ? fromString(String(value)) : root;
  }

  get length() {
    return this.#root?.length ?? 0;
  }

  get lineBreaks() {
    return this.#root?.lineBreaks ?? 0;
  }

  get lineCount() {
    return this.lineBreaks + 1;
  }

  getText(start = 0, end = this.length) {
    if (!Number.isInteger(start) || !Number.isInteger(end) ||
        start < 0 || end < start || end > this.length) {
      throw new RangeError('Invalid text range');
    }
    const output = [];
    getText(this.#root, start, end, output);
    return output.join('');
  }

  insert(offset, value) {
    this.#assertOffset(offset);
    value = String(value ?? '');
    if (!value) return this;

    const [left, right] = split(this.#root, offset);
    return new Rope('', join(join(left, fromString(value)), right));
  }

  delete(start, end) {
    this.#assertRange(start, end);
    if (start === end) return this;

    const [left, rest] = split(this.#root, start);
    const [, right] = split(rest, end - start);
    return new Rope('', join(left, right));
  }

  replace(start, end, value) {
    this.#assertRange(start, end);
    value = String(value ?? '');

    const [left, rest] = split(this.#root, start);
    const [, right] = split(rest, end - start);
    return new Rope('', join(join(left, fromString(value)), right));
  }

  getLineNumberAt(offset) {
    if (!Number.isInteger(offset) || offset < 0 || offset > this.length) {
      throw new RangeError('Offset is out of range');
    }
    return countBreaksBefore(this.#root, offset);
  }

  getLineStart(line) {
    if (!Number.isInteger(line) || line < 0 || line >= this.lineCount) {
      throw new RangeError('Line index is out of range');
    }
    return findLineStart(this.#root, line);
  }

  #assertOffset(offset) {
    if (!Number.isInteger(offset) || offset < 0 || offset > this.length) {
      throw new RangeError('Offset is out of range');
    }
  }

  #assertRange(start, end) {
    this.#assertOffset(start);
    this.#assertOffset(end);
    if (end < start) throw new RangeError('Range end must not precede start');
  }
}

export default Rope;
