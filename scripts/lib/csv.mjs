export const QUOTE = 34
export const COMMA = 44
export const NEWLINE = 10
export const RETURN = 13

/**
 * A small CSV reader. nflverse quotes any field containing a comma, so splitting
 * on commas alone corrupts names like "Smith, Jr." and every column after it.
 */
export function parseCSV(text) {
  const rows = []
  let row = []
  // A field is cut from the text in one piece. Only a quote or a carriage return,
  // which are left out of it, splits it: what came before is kept in field.
  let field = ''
  let start = 0
  let inQuotes = false

  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    // Every mark that matters sorts at or below the comma, and most text above it.
    if (code > COMMA) continue

    if (inQuotes) {
      if (code !== QUOTE) continue
      field += text.slice(start, i)
      if (text.charCodeAt(i + 1) === QUOTE) i++
      else inQuotes = false
      // Of a doubled quote the second is kept. A closing quote is not.
      start = inQuotes ? i : i + 1
    } else if (code === COMMA || code === NEWLINE) {
      row.push(field + text.slice(start, i))
      field = ''
      start = i + 1
      if (code === NEWLINE) {
        rows.push(row)
        row = []
      }
    } else if (code === QUOTE || code === RETURN) {
      field += text.slice(start, i)
      start = i + 1
      inQuotes = code === QUOTE
    }
  }

  field += text.slice(start)
  if (field.length > 0 || row.length > 0) {
    row.push(field)
    rows.push(row)
  }

  const header = rows.shift() || []
  return rows
    .filter((entry) => entry.length === header.length)
    .map((entry) => {
      const record = {}
      for (let i = 0; i < header.length; i++) record[header[i]] = entry[i]
      return record
    })
}

export function toNumber(value) {
  if (value == null || value === '' || value === 'NA') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}
