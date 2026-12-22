import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { json } from '@codemirror/lang-json';
import { yaml } from '@codemirror/lang-yaml';
import { bracketMatching, HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { Compartment, EditorState, type Extension } from '@codemirror/state';
import { EditorView, keymap, placeholder } from '@codemirror/view';
import { tags } from '@lezer/highlight';
import { useEffect, useRef } from 'react';

type Kind = 'json' | 'yaml' | 'text';
const LANGUAGES: Record<Kind, () => Extension> = { json, yaml, text: () => [] };

const look = EditorView.theme({
  '&': {
    background: 'var(--page)',
    color: 'var(--ink)',
    border: '1px solid var(--line)',
    borderRadius: '6px',
    fontSize: '13px',
  },
  '&.cm-focused': { outline: '2px solid var(--received)', outlineOffset: '2px' },
  '.cm-scroller': {
    fontFamily: 'var(--font-mono)',
    lineHeight: '1.5',
    minHeight: '60px',
  },
  '.cm-content': { caretColor: 'var(--ink)', padding: '9px 0' },
  '.cm-line': { padding: '0 11px' },
  '.cm-cursor': { borderLeftColor: 'var(--ink)' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': {
    background: 'var(--line) !important',
  },
  '.cm-placeholder': { color: 'var(--mute)' },
});
const colors = syntaxHighlighting(
  HighlightStyle.define([
    { tag: tags.propertyName, color: 'var(--ink)', fontWeight: '600' },
    { tag: tags.comment, color: 'var(--mute)' },
    { tag: tags.string, color: 'var(--received)' },
    { tag: [tags.number, tags.bool, tags.null], color: 'var(--sent)' },
  ]),
);

export default function CodeEditor({
  label,
  value,
  hint = '',
  language: kind = 'json',
  isTall = false,
  onChange,
  onSubmit,
}: {
  label: string;
  value: string;
  hint?: string;
  language?: Kind;
  /** For a whole file and not only a message. */
  isTall?: boolean;
  onChange: (value: string) => void;
  onSubmit?: () => void;
}) {
  const place = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const language = useRef(new Compartment());
  const latest = useRef({ onChange, onSubmit });
  latest.current = { onChange, onSubmit };
  const first = useRef({ label, value, hint, kind, isTall });

  useEffect(() => {
    const { label, value, hint, kind, isTall } = first.current;
    const editor = new EditorView({
      parent: place.current as HTMLDivElement,
      state: EditorState.create({
        doc: value,
        extensions: [
          keymap.of([
            {
              key: 'Mod-Enter',
              run: () => {
                latest.current.onSubmit?.();
                return true;
              },
            },
            ...historyKeymap,
            // Tab is left alone on purpose: with it, nobody could leave the editor from the keyboard.
            ...defaultKeymap,
          ]),
          history(),
          bracketMatching(),
          language.current.of(LANGUAGES[kind]()),
          colors,
          look,
          EditorView.theme({
            '.cm-scroller': { maxHeight: isTall ? '60vh' : '220px', minHeight: isTall ? '260px' : '60px' },
          }),
          placeholder(hint),
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({ 'aria-label': label }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) latest.current.onChange(update.state.doc.toString());
          }),
        ],
      }),
    });
    view.current = editor;
    return () => editor.destroy();
  }, []);

  useEffect(() => {
    const editor = view.current;
    if (!editor || editor.state.doc.toString() === value) return;
    editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: value } });
  }, [value]);

  useEffect(() => {
    view.current?.dispatch({ effects: language.current.reconfigure(LANGUAGES[kind]()) });
  }, [kind]);

  return <div ref={place} className={`min-w-0 ${isTall ? '' : 'flex-1'}`} />;
}
