// TinyMCE: WordPress's classic editor, Moodle, Canvas. The text box is the body of a frame.
import tinymce from 'tinymce';
import 'tinymce/models/dom';
import 'tinymce/themes/silver';
import 'tinymce/icons/default';
import 'tinymce/skins/ui/oxide/skin.js';
import 'tinymce/skins/ui/oxide/content.js';
import 'tinymce/skins/content/default/content.js';
import { chat, ready } from './page.js';

const sent = [];
const area = document.getElementById('editor').appendChild(document.createElement('textarea'));
tinymce.init({
  target: area, license_key: 'gpl', menubar: false, toolbar: 'bold italic', statusbar: false, height: 220,
  skin_url: 'default', content_css: 'default', promotion: false, branding: false,
  setup(editor) {
    const text = () => editor.getContent().replace(/<br\s*\/?>/g, '\n').replace(/<\/p>\s*<p>/g, '\n').replace(/<\/?p>/g, '').replace(/&nbsp;/g, ' ');
    if (chat) editor.on('keydown', event => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); sent.push(text()); } });
    editor.on('init', () => ready({ text, sent }));
  },
});
