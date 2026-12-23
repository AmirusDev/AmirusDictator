// What every page here shares. ?chat sets the editor up the way chat boxes do: Enter sends.
export const chat = /chat/.test(location.search);

/* Tells the test that the editor is there. text() gives the text the editor itself holds (not what the page
   shows), sent collects what it would have sent, errors what went wrong inside it. */
export function ready(editor) {
  window.editor = { text: editor.text, sent: editor.sent, errors: editor.errors || [] };
}
