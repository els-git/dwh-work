// I26: editor of the query of a SQL mart (CodeMirror 6): highlighting, suggestions of ods tables and columns,
// check while typing (the server explains the query without running it) with the error underlined, Ctrl+Z,
// Shift+Alt+F -- format. Loaded on demand from DmBuilderPanel (a separate chunk of the build).
// The editor lives in a shadow root of its host element: there CodeMirror adds its styles as constructed style
// sheets (adoptedStyleSheets), which the Content-Security-Policy of the server (style-src 'self', I14-07) allows;
// in the document itself it would add <style> elements, which the policy blocks (no frame, gutter, lists).
import { useEffect, useRef } from 'react'
import {
  autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap,
  type CompletionContext, type CompletionResult,
} from '@codemirror/autocomplete'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { bracketMatching, HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { keywordCompletionSource, PostgreSQL, sql } from '@codemirror/lang-sql'
import { linter, lintGutter, type Diagnostic } from '@codemirror/lint'
import { Compartment, EditorState } from '@codemirror/state'
import {
  EditorView, highlightActiveLine, keymap, lineNumbers, placeholder as placeholderText,
} from '@codemirror/view'
import { tags } from '@lezer/highlight'

import { errorRange, suggest, type SqlTable } from './sqlCompletion'

export interface SqlParseResult {
  ok: boolean
  code: string | null
  message: string | null
  position: number | null
  tables: string[]
}

interface Props {
  value: string
  tables: SqlTable[]
  readOnly?: boolean
  placeholder?: string
  onChange?: (text: string) => void
  // Check while typing; null when it could not be done (network, role not configured).
  parse?: (text: string) => Promise<SqlParseResult>
  onParsed?: (result: SqlParseResult | null, text: string) => void
  onFormat?: () => void
}

const highlight = HighlightStyle.define([
  { tag: tags.keyword, color: '#f2a35e', fontWeight: '600' },
  { tag: [tags.string, tags.special(tags.string)], color: '#9fd88a' },
  { tag: [tags.number, tags.bool, tags.null], color: '#7cc4ff' },
  { tag: tags.comment, color: '#7991a8', fontStyle: 'italic' },
  { tag: [tags.operator, tags.punctuation], color: '#b8c8d8' },
  { tag: [tags.typeName, tags.standard(tags.name)], color: '#d6a6ff' },
])

const theme = EditorView.theme({
  '&': {
    color: 'var(--text-main)',
    backgroundColor: 'var(--bg-panel)',
    border: '1px solid var(--text-muted)',
    borderRadius: '6px',
    fontSize: '13px',
  },
  '&.cm-focused': { outline: '1px solid var(--accent)' },
  '.cm-content': {
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
    caretColor: 'var(--accent)',
    minHeight: '240px',
  },
  '.cm-scroller': { maxHeight: '480px', overflow: 'auto' },
  '.cm-gutters': { backgroundColor: 'var(--bg-panel-alt)', color: 'var(--text-muted)', border: 'none' },
  '.cm-activeLine': { backgroundColor: 'rgba(255, 255, 255, 0.04)' },
  '.cm-activeLineGutter': { backgroundColor: 'rgba(255, 255, 255, 0.06)' },
  '&.cm-focused .cm-cursor': { borderLeftColor: 'var(--accent)' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': {
    backgroundColor: 'rgba(242, 140, 40, 0.28)',
  },
  '.cm-matchingBracket': { backgroundColor: 'rgba(242, 140, 40, 0.25)', outline: 'none' },
  '.cm-placeholder': { color: 'var(--text-muted)' },
  '.cm-tooltip': { backgroundColor: 'var(--bg-panel-alt)', border: '1px solid var(--border)', color: 'var(--text-main)' },
  '.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: 'var(--accent-soft)', color: 'var(--text-main)' },
  '.cm-completionDetail': { color: 'var(--text-muted)', marginLeft: '8px', fontStyle: 'normal' },
  '.cm-diagnostic-error': { borderLeftColor: 'var(--danger)' },
  '.cm-lintRange-error': {
    backgroundImage: 'none',
    textDecoration: 'underline wavy var(--danger)',
    textUnderlineOffset: '3px',
  },
}, { dark: true })

function SqlEditor({ value, tables, readOnly = false, placeholder = '', onChange, parse, onParsed, onFormat }: Props) {
  const host = useRef<HTMLDivElement | null>(null)
  const view = useRef<EditorView | null>(null)
  // Latest props for the callbacks of the editor, which is created once.
  const latest = useRef({ tables, onChange, parse, onParsed, onFormat })
  const editable = useRef(new Compartment())
  // Text and mode at creation; later changes come through the effects below.
  const initial = useRef({ value, readOnly, placeholder })

  useEffect(() => {
    latest.current = { tables, onChange, parse, onParsed, onFormat }
  })

  useEffect(() => {
    if (!host.current) {
      return
    }
    const complete = (context: CompletionContext): CompletionResult | null => {
      const word = context.matchBefore(/[\w."]+/)
      if (!word || (word.from === word.to && !context.explicit)) {
        return null
      }
      const text = context.state.doc.toString()
      const items = suggest(text, word.text, latest.current.tables)
      if (!items) {
        return null
      }
      const dot = word.text.lastIndexOf('.')
      const from = dot >= 0 && !items.some(item => item.label.includes('.')) ? word.from + dot + 1 : word.from
      return {
        from,
        options: items.map(item => ({ label: item.label, type: item.type === 'table' ? 'class' : 'property',
          detail: item.detail, boost: item.type === 'column' ? 1 : 0 })),
        validFor: /^[\w."]*$/,
      }
    }
    const check = async (current: EditorView): Promise<Diagnostic[]> => {
      const { parse: run, onParsed: report } = latest.current
      const text = current.state.doc.toString()
      if (!run || text.trim() === '') {
        report?.(null, text)
        return []
      }
      let result: SqlParseResult
      try {
        result = await run(text)
      } catch {
        report?.(null, text)
        return []
      }
      if (current.state.doc.toString() !== text) {
        return [] // the text changed while the server was answering; the next check covers it
      }
      report?.(result, text)
      if (result.ok) {
        return []
      }
      const range = errorRange(text, result.position)
      return [{ from: range.from, to: range.to, severity: 'error', message: result.message ?? result.code ?? '' }]
    }
    const start = initial.current
    const shadow = host.current.shadowRoot ?? host.current.attachShadow({ mode: 'open' })
    shadow.replaceChildren()
    const mount = document.createElement('div')
    shadow.appendChild(mount)
    const state = EditorState.create({
      doc: start.value,
      extensions: [
        lineNumbers(),
        history(),
        bracketMatching(),
        closeBrackets(),
        highlightActiveLine(),
        sql({ dialect: PostgreSQL, upperCaseKeywords: true }),
        syntaxHighlighting(highlight),
        autocompletion({ override: [complete, keywordCompletionSource(PostgreSQL, true)], activateOnTyping: true }),
        linter(check, { delay: 1000 }),
        lintGutter(),
        placeholderText(start.placeholder),
        keymap.of([
          { key: 'Shift-Alt-f', run: () => { latest.current.onFormat?.(); return true } },
          ...closeBracketsKeymap, ...defaultKeymap, ...historyKeymap, ...completionKeymap, indentWithTab,
        ]),
        editable.current.of([EditorState.readOnly.of(start.readOnly), EditorView.editable.of(!start.readOnly)]),
        EditorView.updateListener.of(update => {
          if (update.docChanged) {
            latest.current.onChange?.(update.state.doc.toString())
          }
        }),
        theme,
      ],
    })
    const created = new EditorView({ state, parent: mount, root: shadow })
    view.current = created
    return () => {
      created.destroy()
      view.current = null
    }
  }, [])

  // A new text from outside (another version opened, formatted, saved) replaces the text of the editor.
  useEffect(() => {
    const current = view.current
    if (current && current.state.doc.toString() !== value) {
      current.dispatch({ changes: { from: 0, to: current.state.doc.length, insert: value } })
    }
  }, [value])

  useEffect(() => {
    view.current?.dispatch({ effects: editable.current.reconfigure([
      EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly)]) })
  }, [readOnly])

  return <div className="dm-sql-editor" ref={host} data-readonly={readOnly ? 'true' : 'false'} />
}

export default SqlEditor
