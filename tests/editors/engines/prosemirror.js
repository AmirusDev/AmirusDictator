// ProseMirror by itself: ChatGPT. As a chat box (Enter sends, Shift+Enter breaks the line), and with ?bare as an
// editor that has no line breaks at all, like a title.
import { EditorState } from '@tiptap/pm/state';
import { EditorView } from '@tiptap/pm/view';
import { Schema } from '@tiptap/pm/model';
import { keymap } from '@tiptap/pm/keymap';
import { baseKeymap } from '@tiptap/pm/commands';
import { history, undo, redo } from '@tiptap/pm/history';
import { ready } from './page.js';

const bare = /bare/.test(location.search);
const sent = [];
const schema = new Schema({ nodes: {
  doc: { content: 'block+' },
  paragraph: { group: 'block', content: 'inline*', parseDOM: [{ tag: 'p' }], toDOM: () => ['p', 0] },
  text: { group: 'inline' },
  hard_break: { inline: true, group: 'inline', selectable: false, parseDOM: [{ tag: 'br' }], toDOM: () => ['br'] },
} });
const text = () => view.state.doc.textBetween(0, view.state.doc.content.size, '\n', '\n');
const lineBreak = (state, dispatch) => { dispatch(state.tr.replaceSelectionWith(schema.nodes.hard_break.create()).scrollIntoView()); return true; };
const keys = bare ? {} : { Enter: () => { sent.push(text()); return true; }, 'Shift-Enter': lineBreak };
const view = new EditorView(document.getElementById('editor'), { state: EditorState.create({ schema, plugins: [
  history(), keymap({ 'Mod-z': undo, 'Mod-y': redo, ...keys }), keymap(baseKeymap),
] }) });
ready({ text, sent });
