import test from 'node:test'
import assert from 'node:assert/strict'
import { parseCSV } from '../scripts/lib/csv.mjs'

test('quotes, doubled quotes, line breaks and carriage returns', () => {
  const text = 'name,note\r\n"Smith, Jr.","said ""go"""\r\nJosé,"two\nlines"\r\n"",\r\nab"c,d"e,"x"y"z"'
  assert.deepEqual(parseCSV(text), [
    { name: 'Smith, Jr.', note: 'said "go"' },
    { name: 'José', note: 'two\nlines' },
    { name: '', note: '' },
    { name: 'abc,de', note: 'xyz' }
  ])
})

test('rows with the wrong number of fields are dropped', () => {
  assert.deepEqual(parseCSV('a,b\n1\n\n1,2,3\n1,2\n3,'), [{ a: '1', b: '2' }, { a: '3', b: '' }])
  assert.deepEqual(parseCSV('a,b\n1,"never closed\n2,3\n'), [{ a: '1', b: 'never closed\n2,3\n' }])
  assert.deepEqual(parseCSV(''), [])
  assert.deepEqual(parseCSV('a,b'), [])
})
