import { SelectionSet } from './selection-set.js';
import { DecorationSet } from './decoration-set.js';
import { MarkerSet } from './marker-set.js';

/**
 * Immutable snapshot of the editor's coordinated state.
 * The Document itself remains the authoritative mutable text model.
 */
export class EditorState {
  constructor({
    document,
    selections = SelectionSet.cursor(),
    decorations = DecorationSet.empty(),
    markers = MarkerSet.empty(),
    configuration = null,
    version = document?.version ?? 0
  } = {}) {
    if (!document || typeof document.getText !== 'function' ||
        typeof document.applyEdits !== 'function') {
      throw new TypeError('EditorState requires a Document');
    }
    this.document = document;
    this.selections = SelectionSet.from(selections);
    this.decorations = DecorationSet.from(decorations);
    this.markers = MarkerSet.from(markers);
    this.configuration = configuration;
    this.version = version;
    Object.freeze(this);
  }

  static create(document, options = {}) {
    return new EditorState({ ...options, document });
  }

  update(changes = {}) {
    return new EditorState({
      document: changes.document ?? this.document,
      selections: changes.selections ?? this.selections,
      decorations: changes.decorations ?? this.decorations,
      markers: changes.markers ?? this.markers,
      configuration: changes.configuration ?? this.configuration,
      version: changes.version ?? this.document.version
    });
  }

  withSelections(selections) { return this.update({ selections }); }
  withDecorations(decorations) { return this.update({ decorations }); }
  withMarkers(markers) { return this.update({ markers }); }
  withConfiguration(configuration) { return this.update({ configuration }); }

  toJSON() {
    return {
      version: this.version,
      selections: this.selections.toJSON(),
      decorations: this.decorations.toJSON(),
      markers: this.markers.toJSON()
    };
  }
}

export default EditorState;
