// Tiptap, the usual way to use ProseMirror: Claude, GitLab, Substack and many more.
import { Editor, Extension } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { chat, ready } from './page.js';

const sent = [];
const text = () => editor.getText({ blockSeparator: '\n' });
const Send = Extension.create({ name: 'send', addKeyboardShortcuts: () => ({ Enter: () => { sent.push(text()); return true; } }) });
const editor = new Editor({ element: document.getElementById('editor'), extensions: chat ? [StarterKit, Send] : [StarterKit] });
ready({ text, sent });
