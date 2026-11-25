#!/usr/bin/env node
import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises'
import { basename, dirname, resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const args = process.argv.slice(2)
const sourceArg = args.find((arg) => !arg.startsWith('--'))
const viewArg = args.find((arg) => arg.startsWith('--view='))?.split('=')[1]
const author = process.env.ATLAS_AUTHOR?.trim()
const license = process.env.ATLAS_LICENSE?.trim()
const commercialAllowlist = new Set(['CC0-1.0', 'CC BY 4.0', 'CC BY-SA 4.0', 'Public Domain', 'proprietary-permission'])

function fail(message) {
  console.error(`\nИмпорт остановлен: ${message}\n`)
  process.exit(1)
}

if (!sourceArg) fail('Укажите путь к SVG или URL: npm run import-atlas -- ./atlas-front.svg --view=front')
if (!license || !commercialAllowlist.has(license)) {
  fail('Неизвестна или не подтверждена коммерческая лицензия. Установите ATLAS_LICENSE одним из значений: CC0-1.0, CC BY 4.0, CC BY-SA 4.0, Public Domain, proprietary-permission.')
}
if (!author) fail('Укажите автора или правообладателя через ATLAS_AUTHOR.')

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const anatomyDir = join(root, 'src', 'anatomy')
const map = JSON.parse(await readFile(join(anatomyDir, 'muscle-map.json'), 'utf8'))
const muscles = JSON.parse(await readFile(join(anatomyDir, 'muscles.json'), 'utf8'))
const knownMuscles = new Set(muscles.map((muscle) => muscle.id))
const timestamp = new Date().toISOString().replace(/[:.]/g, '-')

let sourceText
let sourceName
if (/^https?:\/\//i.test(sourceArg)) {
  const response = await fetch(sourceArg, { redirect: 'follow' })
  if (!response.ok) fail(`Не удалось скачать SVG: HTTP ${response.status}`)
  sourceText = await response.text()
  sourceName = sourceArg
} else {
  const file = resolve(process.cwd(), sourceArg)
  sourceText = await readFile(file, 'utf8')
  sourceName = basename(file)
}

if (!/<svg[\s>]/i.test(sourceText)) fail('Файл не похож на SVG. Растровые PNG/JPG нельзя использовать для послойной подсветки.')
const view = viewArg ?? (/back|posterior|зад/i.test(sourceName) ? 'back' : 'front')
if (!['front', 'back'].includes(view)) fail('Для --view используйте front или back.')

// Remove executable or remotely-linked SVG constructs before it enters the application bundle.
let clean = sourceText
  .replace(/<!DOCTYPE[\s\S]*?\]\s*>/gi, '')
  .replace(/<!DOCTYPE[^>]*>/gi, '')
  .replace(/<\?xml-stylesheet[\s\S]*?\?>/gi, '')
  .replace(/<script\b[\s\S]*?<\/script\s*>/gi, '')
  .replace(/<foreignObject\b[\s\S]*?<\/foreignObject\s*>/gi, '')
  .replace(/<iframe\b[\s\S]*?<\/iframe\s*>/gi, '')
  .replace(/<image\b[^>]*\/?\s*>/gi, '')
  .replace(/@import\s+[^;]+;?/gi, '')
  .replace(/\s+on[a-z]+\s*=\s*("[^"]*"|'[^']*')/gi, '')
  .replace(/\s+(?:href|xlink:href)\s*=\s*("(?:https?:|data:|javascript:)[^"]*"|'(?:https?:|data:|javascript:)[^']*')/gi, '')
  .replace(/url\(\s*['"]?(?:https?:|data:|javascript:)[^)]+\)/gi, 'none')

const mapped = new Set()
const usedIds = new Set()
clean = clean.replace(/<g\b([^>]*?)\bid=(['"])([^'"]+)\2([^>]*)>/gi, (whole, before, quote, rawId, after) => {
  const normalized = String(rawId).trim().toLowerCase().replace(/^muscle[-_]/, '').replace(/[^a-z0-9-]+/g, '-').replace(/[_\s]+/g, '-')
  const target = map[rawId] ?? map[`muscle-${normalized}`] ?? (knownMuscles.has(normalized) ? normalized : null)
  if (!target || !knownMuscles.has(target) || usedIds.has(target)) return whole
  mapped.add(target)
  usedIds.add(target)
  const attributes = `${before}${after}`.trim()
  return `<g id="muscle-${target}"${attributes ? ` ${attributes}` : ''}>`
})

const missing = muscles.filter((muscle) => muscle.view === view && !mapped.has(muscle.id)).map((muscle) => ({ id: muscle.id, name: muscle.name_ru }))
if (mapped.size === 0) fail('Не найдено ни одной группы с id, сопоставимым через muscle-map.json. Добавьте соответствия и повторите импорт.')

const targetPath = join(anatomyDir, `${view}.svg`)
const backupDir = join(anatomyDir, 'backups')
await mkdir(backupDir, { recursive: true })
await copyFile(targetPath, join(backupDir, `${view}-${timestamp}.svg`))
await writeFile(targetPath, clean, 'utf8')

const attributionPath = join(anatomyDir, 'ATTRIBUTION.json')
const attribution = JSON.parse(await readFile(attributionPath, 'utf8'))
attribution.assets = (attribution.assets ?? []).filter((asset) => asset.file !== `${view}.svg`)
attribution.assets.push({
  file: `${view}.svg`,
  author,
  license,
  source: sourceName,
  imported_at: new Date().toISOString(),
  commercial_use_confirmed_by_operator: true,
})
attribution.external_assets_used = true
await writeFile(attributionPath, JSON.stringify(attribution, null, 2) + '\n', 'utf8')

console.log(`\nИмпортирован ${view}.svg`)
console.log(`Источник: ${sourceName}`)
console.log(`Лицензия: ${license}; автор: ${author}`)
console.log(`Сопоставлено мышц: ${mapped.size}`)
console.log(`Отсутствуют (${missing.length}): ${missing.length ? missing.map((muscle) => `${muscle.name} [${muscle.id}]`).join(', ') : 'нет'}`)
console.log(`Резервная копия: ${join('src/anatomy/backups', `${view}-${timestamp}.svg`)}`)
console.log('Проверьте визуальный результат и соответствие лицензии источнику перед публикацией.\n')
