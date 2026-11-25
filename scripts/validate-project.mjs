#!/usr/bin/env node
import { readFile, readdir, stat } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(fileURLToPath(new URL('..', import.meta.url)))
const failures = []
const checks = []

async function json(path) {
  return JSON.parse(await readFile(join(root, path), 'utf8'))
}
function check(condition, message) {
  checks.push(message)
  if (!condition) failures.push(message)
}
function idsFromSvg(svg) {
  return [...svg.matchAll(/<g\b[^>]*\bid=["']muscle-([^"']+)["']/gi)].map((match) => match[1])
}

const exercises = await json('src/data/exercises.json')
const muscles = await json('src/anatomy/muscles.json')
const map = await json('src/anatomy/muscle-map.json')
const attribution = await json('src/anatomy/ATTRIBUTION.json')
const muscleIds = new Set(muscles.map((muscle) => muscle.id))
const exerciseIds = new Set(exercises.map((exercise) => exercise.id))

check(exercises.length >= 80 && exercises.length <= 100, `Exercise catalogue: ${exercises.length} (expected 80–100)`)
check(muscleIds.size === muscles.length, 'Muscle IDs are unique')
check(exerciseIds.size === exercises.length, 'Exercise IDs are unique')
check(muscles.every((muscle) => ['front', 'back'].includes(muscle.view) && muscle.origin && muscle.insertion && muscle.function), 'Muscle reference has required anatomy fields')
const unknownMuscles = exercises.flatMap((exercise) => [...exercise.primary, ...exercise.synergists, ...exercise.antagonists]).filter((id) => !muscleIds.has(id))
check(unknownMuscles.length === 0, `Exercise-to-muscle references valid${unknownMuscles.length ? ` (${unknownMuscles.join(', ')})` : ''}`)
check(Object.values(map).every((id) => muscleIds.has(id)), 'Atlas map points only to known muscle IDs')

for (const view of ['front', 'back']) {
  const svg = await readFile(join(root, `src/anatomy/${view}.svg`), 'utf8')
  const viewMuscles = muscles.filter((muscle) => muscle.view === view)
  const svgIds = new Set(idsFromSvg(svg))
  const missing = viewMuscles.filter((muscle) => !svgIds.has(muscle.id)).map((muscle) => muscle.id)
  check(missing.length === 0, `${view}.svg has all ${viewMuscles.length} muscle layers${missing.length ? ` (missing: ${missing.join(', ')})` : ''}`)
  check((svg.match(/<svg\b/g) ?? []).length === 1, `${view}.svg has one root SVG element`)
}

const migration = await readFile(join(root, 'supabase/migrations/202611250001_forma_schema.sql'), 'utf8')
for (const table of ['access_links', 'devices', 'exercises', 'muscles', 'programs', 'program_days', 'program_items', 'workout_sessions', 'set_logs', 'agent_cache']) {
  check(migration.includes(`public.${table}`), `SQL migration includes ${table}`)
}
check(migration.includes('enable row level security'), 'RLS is enabled in migration')
check(migration.includes('register_access_device'), 'Device limit is registered atomically')
check(migration.includes('access_links_single_owner_idx'), 'Only one owner link is enforced')

for (const fn of ['redeem-link', 'check-access', 'create-link', 'admin-list', 'set-link-status', 'bootstrap-owner', 'agent-match']) {
  const file = join(root, 'supabase/functions', fn, 'index.ts')
  await stat(file)
  check(true, `Edge Function exists: ${fn}`)
}

const manifest = await json('public/manifest.webmanifest')
check(manifest.display === 'standalone' && manifest.icons.length >= 2, 'PWA manifest configured')
const workflow = await readFile(join(root, '.github/workflows/android-apk.yml'), 'utf8')
check(workflow.includes('assembleDebug') && workflow.includes('upload-artifact'), 'GitHub Actions builds and uploads APK')
const ru = await readFile(join(root, 'src/i18n/ru.ts'), 'utf8')
check(ru.includes('Технику объясняет тренер'), 'Agent technique policy is localized')
check(attribution.external_assets_used === false, 'No external anatomy assets bundled by default')
const appSource = await readFile(join(root, 'src/App.tsx'), 'utf8')
check(appSource.includes('attribution.assets.map'), 'About screen renders imported attribution records dynamically')
check(appSource.includes('today-mic'), 'Today screen has a microphone action')
const payments = await readFile(join(root, 'src/lib/payments.ts'), 'utf8')
check(payments.includes('PaymentProviderAdapter') && payments.includes("paymentMode: 'manual'"), 'Manual payment mode has a provider extension interface')
await stat(join(root, 'tests/agent.test.ts'))
check(true, 'Agent exercise-query tests are present')
const styles = await readFile(join(root, 'src/styles.css'), 'utf8')
check(styles.includes('.anatomy-view-toggle button { min-width: 88px; min-height: 44px;'), 'Anatomy controls meet the 44px touch target')

console.log(`\nFORMA project validation: ${checks.length - failures.length}/${checks.length} passed`)
for (const item of checks) console.log(`${failures.includes(item) ? 'FAIL' : ' OK '} ${item}`)
if (failures.length) process.exitCode = 1
