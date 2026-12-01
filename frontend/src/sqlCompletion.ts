// I26: suggestions of the SQL editor of a mart: tables of schema ods and their columns (R4 = A with columns).
// Pure functions without the editor, so they are easy to test and to read.

export interface SqlTable {
  table_name: string
  columns: { name: string, type: string }[]
}

export interface Suggestion {
  label: string
  type: 'table' | 'column'
  detail: string
}

// Words after which an identifier is not an alias of the table before it.
const NOT_ALIAS = new Set([
  'where', 'on', 'join', 'left', 'right', 'inner', 'full', 'cross', 'natural', 'group', 'order', 'having', 'limit',
  'offset', 'union', 'intersect', 'except', 'using', 'lateral', 'window', 'fetch', 'for', 'and', 'or', 'select',
  'from', 'as', 'with', 'when', 'then', 'else', 'end', 'returning',
])

const TABLE_REF = /\b(?:from|join)\s+(?:"?ods"?\s*\.\s*)"?([a-z_][a-z0-9_]*)"?(?:\s+(?:as\s+)?"?([a-z_][a-z0-9_]*)"?)?/gi

/** Tables of ods named in FROM / JOIN of the text, with their aliases: alias or table name -> table name. */
export function referencedTables(text: string, known: Set<string>): Map<string, string> {
  const found = new Map<string, string>()
  for (const match of text.matchAll(TABLE_REF)) {
    const table = match[1].toLowerCase()
    if (!known.has(table)) {
      continue
    }
    found.set(table, table)
    const alias = match[2]?.toLowerCase()
    if (alias && !NOT_ALIAS.has(alias)) {
      found.set(alias, table)
    }
  }
  return found
}

function columnsOf(table: SqlTable, withTable: boolean): Suggestion[] {
  return table.columns.map(column => ({
    label: column.name,
    type: 'column' as const,
    detail: withTable ? `${table.table_name} · ${column.type}` : column.type,
  }))
}

/**
 * Suggestions for the word before the cursor.
 * - "ods." -> tables of ods;
 * - "<alias or table>." -> columns of that table;
 * - a word without a dot -> columns of the tables of the query (or of all ods tables while the query names none),
 *   then the tables as "ods.<table>".
 * Returns null when there is nothing to suggest (the editor then offers only the SQL key words).
 */
export function suggest(text: string, word: string, tables: SqlTable[]): Suggestion[] | null {
  const byName = new Map(tables.map(table => [table.table_name, table]))
  const dot = word.lastIndexOf('.')
  if (dot >= 0) {
    const owner = word.slice(0, dot).replace(/"/g, '').toLowerCase()
    if (owner === 'ods') {
      return tables.map(table => ({ label: table.table_name, type: 'table' as const,
        detail: `${table.columns.length}` }))
    }
    const table = byName.get(referencedTables(text, new Set(byName.keys())).get(owner) ?? owner)
    return table ? columnsOf(table, false) : null
  }
  const referenced = [...new Set(referencedTables(text, new Set(byName.keys())).values())]
  const columnTables = referenced.length > 0 ? referenced.map(name => byName.get(name)!) : tables
  const columns = columnTables.flatMap(table => columnsOf(table, true))
  const tableItems = tables.map(table => ({ label: `ods.${table.table_name}`, type: 'table' as const,
    detail: `${table.columns.length}` }))
  return [...columns, ...tableItems]
}

/** Range of the word around a 0-based error position, for underlining. */
export function errorRange(text: string, position: number | null): { from: number, to: number } {
  if (position === null || position < 0 || position > text.length) {
    const end = text.indexOf('\n')
    return { from: 0, to: end < 0 ? text.length : end }
  }
  const rest = text.slice(position)
  const word = /^("[^"]*"|[\w.]+|\S)/.exec(rest)
  const to = position + (word ? word[0].length : 0)
  return { from: position, to: Math.max(to, position) }
}
