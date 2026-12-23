import { readFile, writeFile } from 'node:fs/promises'
import { migrateToLatest } from '../src/stores.js'

const [source, destination] = process.argv.slice(2)
if (!source || !destination) {
  console.error('Usage: npm run migrate:backup -- <source.json> <new-file.json>')
  process.exit(1)
}
const original = JSON.parse((await readFile(source, 'utf8')).replace(/^\uFEFF/, ''))
if (!Array.isArray(original.timetable) || !Array.isArray(original.homework) || (original.version || 1) > 3) {
  throw new Error('Unsupported backup format')
}
const updated = migrateToLatest(structuredClone(original))
updated.exportedAt = new Date().toISOString()
await writeFile(destination, JSON.stringify(updated, null, 2) + '\n', { encoding:'utf8', flag:'wx' })
console.log('Created ' + destination)
