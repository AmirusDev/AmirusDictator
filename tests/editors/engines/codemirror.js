// CodeMirror 6: the text boxes of code and Markdown tools.
import { EditorView, basicSetup } from 'codemirror';
import { markdown } from '@codemirror/lang-markdown';
import { ready } from './page.js';

const view = new EditorView({ parent: document.getElementById('editor'), extensions: [basicSetup, markdown(), EditorView.lineWrapping] });
ready({ text: () => view.state.doc.toString(), sent: [] });
