'use strict';
// The extension against the real editors that large sites are built on.
//
//   npm run test:editors      installs the editors (package.json in this folder) and runs this file
//
// Each editor keeps its own copy of the text. The test dictates into it through the extension and then asks the
// editor, not the page, what it holds. With ?chat the editor is set up the way chat boxes are, so that Enter
// sends: nothing dictated may ever send.
//
// The speech is the stand-in recognizer of the other end-to-end tests (see ../e2e/helpers/extension.js). The
// sites themselves are not visited: this checks the engines, not what each site adds on top of them.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { launchExtension } = require('../e2e/helpers/extension.js');
const { becomes, holds, pause } = require('../e2e/helpers/wait.js');
const { watch } = require('../e2e/helpers/app.js');
const { startServer } = require('../../scripts/serve.js');
const { build } = require('./build.js');

/* box: where to click to type; 'iframe >> body' is the body of a frame.
   oneLine: the editor has no line breaks to give.
   keeps: what the editor itself leaves standing when all of its lines are typed over. CodeMirror 6.44 keeps an
   empty last line, from the keyboard as well: the browser takes the lines away and CodeMirror still counts the
   line break that followed the first one. */
const EDITORS = [
  { name: 'Quill', page: 'quill.html', box: '.ql-editor' },
  { name: 'Quill as a chat box', page: 'quill.html?chat', box: '.ql-editor' },
  { name: 'Lexical', page: 'lexical.html', box: '#editor' },
  { name: 'Lexical as a chat box', page: 'lexical.html?chat', box: '#editor' },
  { name: 'ProseMirror as a chat box', page: 'prosemirror.html', box: '.ProseMirror' },
  { name: 'ProseMirror with no line breaks', page: 'prosemirror.html?bare', box: '.ProseMirror', oneLine: true },
  { name: 'Tiptap', page: 'tiptap.html', box: '.ProseMirror' },
  { name: 'Tiptap as a chat box', page: 'tiptap.html?chat', box: '.ProseMirror' },
  { name: 'Draft.js', page: 'draft.html', box: '.public-DraftEditor-content' },
  { name: 'Draft.js as a chat box', page: 'draft.html?chat', box: '.public-DraftEditor-content' },
  { name: 'Slate', page: 'slate.html', box: '#slate' },
  { name: 'Slate as a chat box', page: 'slate.html?chat', box: '#slate' },
  { name: 'CKEditor 5', page: 'ckeditor5.html', box: '.ck-editor__editable' },
  { name: 'CKEditor 5 as a chat box', page: 'ckeditor5.html?chat', box: '.ck-editor__editable' },
  { name: 'TinyMCE', page: 'tinymce.html', box: 'iframe >> body' },
  { name: 'TinyMCE as a chat box', page: 'tinymce.html?chat', box: 'iframe >> body' },
  { name: 'Trix', page: 'trix.html', box: 'trix-editor' },
  { name: 'Trix as a chat box', page: 'trix.html?chat', box: 'trix-editor' },
  { name: 'CodeMirror', page: 'codemirror.html', box: '.cm-content', keeps: '\n' },
];

let ext, site, pages;
test.before(async () => {
  pages = await build();
  site = await startServer({ port: 0, root: pages });
  ext = await launchExtension();
});
test.after(async () => {
  if (ext) await ext.close();
  if (site) await new Promise(done => site.server.close(done));
  if (pages) fs.rmSync(pages, { recursive: true, force: true });
});

for (const editor of EDITORS) {
  test(`${editor.name}: the editor gets the words and the line breaks, nothing is sent, and it works on afterwards`, async t => {
    const page = await ext.context.newPage();
    t.after(() => page.close());
    const problems = watch(page);
    await page.goto(site.url + editor.page);
    await page.waitForFunction(() => !!window.editor);
    const [frame, inside] = editor.box.includes(' >> ') ? editor.box.split(' >> ') : [null, editor.box];
    await (frame ? page.frameLocator(frame).locator(inside) : page.locator(inside)).click();
    await ext.pressButton(page);
    await becomes(async () => (await ext.state()).phase, 'live');
    await holds(async () => (await ext.speechStatus()).active, 'the recognizer is listening');
    const text = () => page.evaluate(() => window.editor.text());
    const say = async (words, expected) => {
      await ext.speech('say', words);
      await becomes(text, expected, `after “${words}”`);
    };
    // A space where the editor has no line breaks to give.
    const line = editor.oneLine ? ' ' : '\n', paragraph = editor.oneLine ? ' ' : '\n\n';

    await say('আমি ভাত খাই', 'আমি ভাত খাই।');
    await say('তুমি কেমন আছো', 'আমি ভাত খাই। তুমি কেমন আছো?');
    await say('প্রথম লাইন নতুন লাইন দ্বিতীয় লাইন', `আমি ভাত খাই। তুমি কেমন আছো? প্রথম লাইন${line}দ্বিতীয় লাইন।`);
    await ext.speech('say', 'নতুন প্যারাগ্রাফ');
    await say('ধন্যবাদ', `আমি ভাত খাই। তুমি কেমন আছো? প্রথম লাইন${line}দ্বিতীয় লাইন।${paragraph}ধন্যবাদ।`);

    // The editor is still in step with the page: typing by hand carries on where dictation stopped.
    await page.keyboard.type(' ok');
    await becomes(text, `আমি ভাত খাই। তুমি কেমন আছো? প্রথম লাইন${line}দ্বিতীয় লাইন।${paragraph}ধন্যবাদ। ok`);

    /* A key pressed by hand. Nobody presses one before the editor has drawn what it was last given (Trix puts
       the cursor back when that happens), and editors take a moment to notice where the cursor went. */
    const press = async key => {
      await pause(200);
      await page.keyboard.press(key);
      await pause(200);
    };
    const kept = editor.keeps || '';

    // Dictating over a selection replaces it; dictating in front of a word keeps the two apart.
    await press('Control+a');
    await say('সব নতুন', 'সব নতুন।' + kept);
    await press('Home');
    await say('শুরু', 'শুরু। সব নতুন।' + kept);

    assert.deepEqual(await page.evaluate(() => window.editor.sent), [], 'nothing was sent');
    assert.deepEqual(await page.evaluate(() => window.editor.errors), [], 'the editor is in one piece');
    assert.deepEqual(problems, []);
  });
}
