/** Generic Tab / Shift+Tab navigation over selections supplied by insert providers. */
export class TabStopsSession {
  #selections;
  #active = 0;
  constructor(selections = [], offset = 0) {
    this.#selections = selections
      .filter(item => Number.isInteger(item?.start) && Number.isInteger(item?.end))
      .map(item => ({ start: item.start + offset, end: item.end + offset }));
  }
  current() {
    const item = this.#selections[this.#active];
    return item ? { ...item } : null;
  }
  move(direction = 1) {
    const next = this.#active + (direction < 0 ? -1 : 1);
    if (next < 0 || next >= this.#selections.length) return null;
    this.#active = next;
    return this.current();
  }
  update(before, after) {
    before = String(before ?? '');
    after = String(after ?? '');
    if (before === after) return true;
    let prefix = 0;
    while (prefix < before.length && prefix < after.length && before[prefix] === after[prefix]) prefix++;
    let suffix = 0;
    while (suffix < before.length - prefix && suffix < after.length - prefix &&
      before[before.length - 1 - suffix] === after[after.length - 1 - suffix]) suffix++;
    const oldEnd = before.length - suffix;
    const newEnd = after.length - suffix;
    const delta = newEnd - oldEnd;
    const active = this.#selections[this.#active];
    for (const selection of this.#selections) {
      if (selection === active && prefix >= selection.start && oldEnd <= selection.end) {
        selection.end += delta;
      } else if (oldEnd <= selection.start) {
        selection.start += delta;
        selection.end += delta;
      } else if (prefix >= selection.start && oldEnd <= selection.end) {
        selection.end += delta;
      } else if (prefix < selection.end && oldEnd > selection.start) {
        return false;
      }
    }
    return true;
  }
}

export const TabStopsExtension = Object.freeze({
  name: 'TabStops',
  activate() {
    let session = null;
    let previousValue = '';
    return {
      beginInsertion({ result, offset, value }) {
        session = Array.isArray(result?.selections) && result.selections.length
          ? new TabStopsSession(result.selections, offset)
          : null;
        previousValue = String(value ?? '');
        return session?.current() ?? null;
      },
      handleInput({ value }) {
        if (!session) return;
        if (!session.update(previousValue, value)) session = null;
        previousValue = String(value ?? '');
      },
      handleKeydown({ event, editor, syncSelection }) {
        if (!session || event.key !== 'Tab' || event.ctrlKey || event.altKey || event.metaKey) return false;
        const selection = session.move(event.shiftKey ? -1 : 1);
        if (!selection) {
          session = null;
          return false;
        }
        event.preventDefault();
        editor.setSelectionRange(selection.start, selection.end);
        syncSelection?.();
        editor.focus();
        return true;
      }
    };
  }
});
export default TabStopsExtension;
