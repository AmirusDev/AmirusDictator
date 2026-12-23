// Slate: Discord, and many React sites.
import React from 'react';
import { createRoot } from 'react-dom/client';
import { createEditor, Node } from 'slate';
import { Slate, Editable, withReact } from 'slate-react';
import { withHistory } from 'slate-history';
import { chat, ready } from './page.js';

const sent = [], errors = [];
window.addEventListener('error', event => errors.push(event.message));
function Box() {
  const editor = React.useMemo(() => {
    const made = withHistory(withReact(createEditor()));
    if (chat) made.insertBreak = () => { sent.push(text()); };   // Enter sends, and so does what phones send for Enter
    return made;
  }, []);
  const text = () => editor.children.map(node => Node.string(node)).join('\n');
  React.useEffect(() => ready({ text, sent, errors }), []);
  const onKeyDown = event => {
    if (chat && event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); sent.push(text()); }
  };
  return React.createElement(Slate, { editor, initialValue: [{ type: 'paragraph', children: [{ text: '' }] }] },
    React.createElement(Editable, { id: 'slate', onKeyDown, style: { minHeight: '120px' } }));
}
createRoot(document.getElementById('editor')).render(React.createElement(Box));
