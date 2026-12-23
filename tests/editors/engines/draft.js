// Draft.js: X (Twitter), and many React sites of its time.
import React from 'react';
import { createRoot } from 'react-dom/client';
import { Editor, EditorState, RichUtils } from 'draft-js';
import { chat, ready } from './page.js';

const sent = [], errors = [];
let text = () => '';
class Guard extends React.Component {   // React takes the whole editor down when the page was changed under it
  constructor(props) { super(props); this.state = { broken: false }; }
  static getDerivedStateFromError() { return { broken: true }; }
  componentDidCatch(err) { errors.push(String(err && err.message || err)); }
  render() { return this.state.broken ? null : this.props.children; }
}
function Box() {
  const [state, setState] = React.useState(() => EditorState.createEmpty());
  text = () => state.getCurrentContent().getPlainText('\n');
  React.useEffect(() => ready({ text: () => text(), sent, errors }), []);
  // As a chat box: Enter sends, Shift+Enter makes a new line.
  const handleReturn = event => {
    if (event.shiftKey) setState(RichUtils.insertSoftNewline(state)); else sent.push(text());
    return 'handled';
  };
  return React.createElement(Editor, chat ? { editorState: state, onChange: setState, handleReturn } : { editorState: state, onChange: setState });
}
createRoot(document.getElementById('editor')).render(React.createElement(Guard, null, React.createElement(Box)));
