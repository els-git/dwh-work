// I26: formatting of the query of a SQL mart (R2 = A): key words in upper case, indent of 2 spaces, one column
// per line. Only white space and the case of key words change; names in quotes and string values stay as they are.
// Loaded on demand (the formatter is a separate chunk of the build).
import { format } from 'sql-formatter'

export function formatSql(text: string): string {
  return format(text, {
    language: 'postgresql',
    keywordCase: 'upper',
    tabWidth: 2,
    linesBetweenQueries: 1,
  })
}
