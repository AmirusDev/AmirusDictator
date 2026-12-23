// CKEditor 5: Microsoft Teams, and many content systems.
import { ClassicEditor, Essentials, Paragraph, Bold, Italic } from 'ckeditor5';
import 'ckeditor5/ckeditor5.css';
import { chat, ready } from './page.js';

const sent = [];
ClassicEditor.create(document.getElementById('editor'), { licenseKey: 'GPL', plugins: [Essentials, Paragraph, Bold, Italic], toolbar: ['bold', 'italic'] }).then(editor => {
  const text = () => editor.getData().replace(/<br>/g, '\n').replace(/<\/p><p>/g, '\n').replace(/<\/?p>/g, '').replace(/&nbsp;/g, ' ');
  // As a chat box: Enter sends. This is the editor's own "enter", which phones' keyboards reach too.
  if (chat) editor.editing.view.document.on('enter', (event, data) => {
    if (data.isSoft) return;
    sent.push(text());
    data.preventDefault();
    event.stop();
  }, { priority: 'high' });
  ready({ text, sent });
});
