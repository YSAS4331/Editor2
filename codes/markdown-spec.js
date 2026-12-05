import { MarkdownParser } from './parsers/markdown.js';

const SPEC_URL = 'https://raw.githubusercontent.com/commonmark/commonmark-spec/master/spec.json';
const $ = selector => document.querySelector(selector);
const escapeText = value => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escapeAttr = value => escapeText(value).replace(/"/g, '&quot;');

function inline(nodes = []) {
  return nodes.map(node => {
    const children = inline(node.children || []);
    switch (node.type) {
      case 'Text': return escapeText(node.value);
      case 'Escape': return escapeText(node.value);
      case 'CodeSpan': return '<code>' + escapeText(node.value) + '</code>';
      case 'Strong': return '<strong>' + children + '</strong>';
      case 'Emphasis': return '<em>' + children + '</em>';
      case 'Link': return '<a href="' + escapeAttr(node.destination) + '"' + (node.title == null ? '' : ' title="' + escapeAttr(node.title) + '"') + '>' + children + '</a>';
      case 'Image': return '<img src="' + escapeAttr(node.destination) + '" alt="' + escapeAttr(node.label || '') + '"' + (node.title == null ? '' : ' title="' + escapeAttr(node.title) + '"') + ' />';
      case 'Autolink': return '<a href="' + escapeAttr(node.destination) + '">' + escapeText(node.label) + '</a>';
      default: return escapeText(node.value || '');
    }
  }).join('');
}

function blocks(nodes = []) {
  return nodes.map(node => {
    const children = node.children || [];
    switch (node.type) {
      case 'Heading': return '<h' + node.depth + '>' + inline(children) + '</h' + node.depth + '>\n';
      case 'Paragraph': return '<p>' + inline(children) + '</p>\n';
      case 'Blockquote': return '<blockquote>\n' + blocks(children) + '</blockquote>\n';
      case 'ThematicBreak': return '<hr />\n';
      case 'List': {
        const tag = node.ordered ? 'ol' : 'ul';
        const start = node.ordered && node.startNumber !== 1 ? ' start="' + node.startNumber + '"' : '';
        return '<' + tag + start + '>\n' + children.map(item => '<li>' + blocks(item.children || []) + '</li>\n').join('') + '</' + tag + '>\n';
      }
      case 'CodeBlock': {
        const language = node.language ? ' class="language-' + escapeAttr(node.language) + '"' : '';
        return '<pre><code' + language + '>' + escapeText(node.value || '') + '\n</code></pre>\n';
      }
      default: return '';
    }
  }).join('');
}

function normalizeHTML(html) {
  const container = document.createElement('div');
  container.innerHTML = html.trim();
  return container.innerHTML;
}

function renderAST(ast) {
  return blocks(ast.children || []);
}

function showFailure(test, actual, error) {
  const item = document.createElement('details');
  const summary = document.createElement('summary');
  summary.className = 'fail';
  summary.textContent = 'FAIL · ' + test.example + ' · ' + test.section;
  item.append(summary);
  const meta = document.createElement('div');
  meta.className = 'meta';
  meta.textContent = error || 'Output differs';
  item.append(meta);
  for (const [label, value] of [['Markdown', test.markdown], ['Expected HTML', test.html], ['Actual HTML', actual]]) {
    const heading = document.createElement('p');
    heading.textContent = label;
    const pre = document.createElement('pre');
    pre.textContent = value;
    item.append(heading, pre);
  }
  $('#results').append(item);
}

async function run() {
  const button = $('#run');
  button.disabled = true;
  $('#results').replaceChildren();
  $('#summary').textContent = 'Loading official CommonMark examples…';
  try {
    const response = await fetch(SPEC_URL);
    if (!response.ok) throw new Error('Spec download failed: HTTP ' + response.status);
    const tests = await response.json();
    let passed = 0, failed = 0;
    for (const test of tests) {
      let actual = '';
      let error = '';
      try {
        const result = MarkdownParser.parse([], test.markdown);
        actual = renderAST(result.ast || result);
        if (normalizeHTML(actual) === normalizeHTML(test.html)) passed++;
        else {
          failed++;
          showFailure(test, actual);
        }
      } catch (cause) {
        failed++;
        error = cause?.stack || String(cause);
        showFailure(test, actual, error);
      }
      $('#summary').textContent = passed + ' / ' + tests.length + ' passed · ' + failed + ' failed';
    }
    $('#summary').textContent = passed + ' / ' + tests.length + ' passed · ' + failed + ' failed';
  } catch (error) {
    $('#summary').textContent = 'Unable to run tests: ' + (error?.message || error);
  } finally {
    button.disabled = false;
  }
}

$('#run').addEventListener('click', run);
