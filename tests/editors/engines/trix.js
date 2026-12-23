// Trix: Basecamp, HEY, and Rails sites.
import 'trix';
import { chat, ready } from './page.js';

const sent = [];
const box = document.getElementById('editor').appendChild(document.createElement('trix-editor'));
box.addEventListener('trix-initialize', () => {
  const text = () => box.editor.getDocument().toString().replace(/\n$/, '');
  if (chat) box.addEventListener('keydown', event => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); sent.push(text()); } });
  ready({ text, sent });
});
