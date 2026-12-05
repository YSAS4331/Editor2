const TAGS = [
  'param','returns','type','typedef','property','callback','template',
  'deprecated','example','see','throws','async','readonly','public',
  'private','protected','override','extends','implements','this'
];

export function createJSDocCompletionRule() {
  return Object.freeze({
    id: 'extension-jsdoc',
    priority: 80,
    showWithoutPrefix: true,
    match({ source, position, language }) {
      if (!['javascript','js','jsx','typescript','ts'].includes(String(language?.id ?? language?.name ?? 'javascript').toLowerCase())) return false;
      const lineStart = source.lastIndexOf('\\n', position - 1) + 1;
      const before = source.slice(lineStart, position);
      const open = source.lastIndexOf('/**', position);
      const close = source.lastIndexOf('*/', position);
      return open >= 0 && open > close && /^\\s*\\*?\\s*@?[\\w-]*$/.test(before);
    },
    items({ source, position }) {
      const lineStart = source.lastIndexOf('\\n', position - 1) + 1;
      const line = source.slice(lineStart, position);
      const match = line.match(/@([\\w-]*)$/);
      const prefix = match?.[1] ?? '';
      return TAGS.filter(tag => tag.startsWith(prefix)).map(tag => ({
        label: '@' + tag,
        insertText: '@' + tag,
        kind: 'JSDoc Tag',
        extension: 'JSDoc',
        detail: 'JSDoc annotation',
        replaceFrom: match ? position - prefix.length - 1 : position,
        replaceTo: position
      }));
    }
  });
}

export default createJSDocCompletionRule;
