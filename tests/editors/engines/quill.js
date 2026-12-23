// Quill: Slack, LinkedIn, Gemini.
import Quill from 'quill';
import 'quill/dist/quill.core.css';
import { chat, ready } from './page.js';

const sent = [];
const send = { key: 'Enter', shiftKey: false, handler() { sent.push(quill.getText()); return false; } };
const quill = new Quill('#editor', chat ? { modules: { keyboard: { bindings: { send } } } } : {});
ready({ text: () => quill.getText().replace(/\n$/, ''), sent });
