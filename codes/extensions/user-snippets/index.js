const EXTENSION_ID = "UserSnippets";

const getPrefixes = snippet => {
  const values = Array.isArray(snippet?.prefix) ? snippet.prefix : [snippet?.prefix];
  return [...new Set(values.filter(value => typeof value === "string" && value.length))];
};

const getSnippetEntries = (snippets, language) => {
  const definitions = snippets?.[language];
  if (!definitions || typeof definitions !== "object" || Array.isArray(definitions)) return [];
  return Object.entries(definitions).flatMap(([name, snippet]) => {
    if (!snippet || typeof snippet !== "object" || Array.isArray(snippet)) return [];
    const body = Array.isArray(snippet.body) ? snippet.body.join("\n") : snippet.body;
    if (typeof body !== "string") return [];
    return getPrefixes(snippet).map(prefix => ({
      name,
      prefix,
      body,
      description: typeof snippet.description === "string" ? snippet.description : ""
    }));
  });
};

const parseSnippetBody = source => {
  const text = [];
  const selections = [];
  let finalCursor = null;

  const addSelection = (index, start, end) => {
    if (index === 0) {
      finalCursor = start;
      return;
    }
    selections.push({ index, start, end });
  };

  for (let i = 0; i < source.length;) {
    if (source[i] === "\\" && i + 1 < source.length &&
        ["$", "\\", "}"].includes(source[i + 1])) {
      text.push(source[i + 1]);
      i += 2;
      continue;
    }

    if (source[i] !== "$") {
      text.push(source[i++]);
      continue;
    }

    const simple = source.slice(i).match(/^\$(\d+)/);
    if (simple) {
      const index = Number(simple[1]);
      const offset = text.join("").length;
      addSelection(index, offset, offset);
      i += simple[0].length;
      continue;
    }

    const placeholder = source.slice(i).match(/^\$\{(\d+)(?::([^}]*?)|\|([^}]*?)\|)?\}/);
    if (placeholder) {
      const index = Number(placeholder[1]);
      const value = placeholder[2] ?? placeholder[3]?.split(",")[0] ?? "";
      const start = text.join("").length;
      text.push(value);
      addSelection(index, start, start + value.length);
      i += placeholder[0].length;
      continue;
    }

    text.push(source[i++]);
  }

  const output = text.join("");
  selections.sort((a, b) => a.index - b.index || a.start - b.start);
  if (finalCursor != null) {
    selections.push({ index: 0, start: finalCursor, end: finalCursor });
  } else if (!selections.length) {
    finalCursor = output.length;
  }

  return {
    text: output,
    ...(selections.length
      ? { selections: selections.map(({ start, end }) => ({ start, end })) }
      : { cursorOffset: finalCursor ?? output.length })
  };
};

export const UserSnippetsExtension = Object.freeze({
  name: EXTENSION_ID,

  activate(context) {
    const getRules = () => {
      const snippets = context.options?.snippets ?? {};
      return [{
        id: "user-snippets",
        priority: 40,
        match: ({ language, source, position, prefix = "" }) => {
          const languageId = language?.id;
          if (!languageId || !getSnippetEntries(snippets, languageId).length) return false;
          const typed = prefix || source.slice(0, position).match(/[\\w$-]+$/)?.[0] || "";
          if (!typed) return false;
          return getSnippetEntries(snippets, languageId)
            .some(entry => entry.prefix.toLocaleLowerCase().startsWith(typed.toLocaleLowerCase()));
        },
        items: ({ language, source, position, prefix = "" }) => {
          const languageId = language?.id;
          if (!languageId) return [];
          const typed = prefix || source.slice(0, position).match(/[\\w$-]+$/)?.[0] || "";
          return getSnippetEntries(snippets, languageId)
            .filter(entry => entry.prefix.toLocaleLowerCase().startsWith(typed.toLocaleLowerCase()))
            .map(entry => ({
              label: `${entry.prefix} — ${entry.name}`,
              insertText: JSON.stringify([languageId, entry.name, entry.prefix]),
              kind: "snippet",
              detail: entry.description || entry.name,
              extension: EXTENSION_ID,
              priority: 55
            }));
        }
      }];
    };

    return {
      getCompletionRules() {
        return getRules();
      },

      resolveCompletion(item) {
        if (item?.extension !== EXTENSION_ID) return null;
        let key;
        try {
          key = JSON.parse(item.insertText);
        } catch {
          return null;
        }
        if (!Array.isArray(key) || key.length !== 3) return null;
        const [language, name, prefix] = key;
        const entry = getSnippetEntries(context.options?.snippets ?? {}, language)
          .find(candidate => candidate.name === name && candidate.prefix === prefix);
        return entry ? parseSnippetBody(entry.body) : null;
      }
    };
  }
});

export default UserSnippetsExtension;
