// Lexical: Facebook, Messenger, WhatsApp Web, Threads, Reddit. Rich text as in a post; plain text as in a chat box.
import { createEditor, $getRoot, $createParagraphNode, KEY_ENTER_COMMAND, INSERT_PARAGRAPH_COMMAND, COMMAND_PRIORITY_HIGH } from 'lexical';
import { registerRichText } from '@lexical/rich-text';
import { registerPlainText } from '@lexical/plain-text';
import { registerHistory, createEmptyHistoryState } from '@lexical/history';
import { chat, ready } from './page.js';

const sent = [], errors = [];
const root = document.getElementById('editor');
root.contentEditable = 'true';
const editor = createEditor({ namespace: 'test', onError: err => errors.push(String(err && err.message || err)) });
editor.setRootElement(root);
if (chat) registerPlainText(editor); else registerRichText(editor);
registerHistory(editor, createEmptyHistoryState(), 300);
const text = () => editor.getEditorState().read(() => $getRoot().getTextContent());
if (chat) {
  // Enter sends. On phones Enter arrives as "new paragraph", so that sends as well.
  editor.registerCommand(KEY_ENTER_COMMAND, event => {
    if (event && event.shiftKey) return false;
    if (event) event.preventDefault();
    sent.push(text());
    return true;
  }, COMMAND_PRIORITY_HIGH);
  editor.registerCommand(INSERT_PARAGRAPH_COMMAND, () => { sent.push(text()); return true; }, COMMAND_PRIORITY_HIGH);
}
editor.update(() => { if ($getRoot().getFirstChild() === null) $getRoot().append($createParagraphNode()); });
ready({ text, sent, errors });
