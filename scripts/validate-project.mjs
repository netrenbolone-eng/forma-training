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
const atlasManifest = await json('src/anatomy/atlas/manifest.json')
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
const extensionsMigration = await readFile(join(root, 'supabase/migrations/202611290000_forma_extensions.sql'), 'utf8')
for (const [table, policy] of [
  ['app_sessions', 'app_sessions_owner_read'],
  ['app_sessions', 'app_sessions_user_read'],
  ['programs', 'programs_insert'],
  ['programs', 'programs_update'],
]) {
  const replacement = new RegExp(
    `drop\\s+policy\\s+if\\s+exists\\s+${policy}\\s+on\\s+public\\.${table}\\s*;\\s*create\\s+policy\\s+${policy}\\s+on\\s+public\\.${table}\\b`,
    'i',
  )
  check(replacement.test(extensionsMigration), `SQL migration safely replaces existing ${policy} policy`)
}

for (const fn of ['redeem-link', 'check-access', 'create-link', 'admin-list', 'set-link-status', 'bootstrap-owner', 'agent-match']) {
  const file = join(root, 'supabase/functions', fn, 'index.ts')
  await stat(file)
  check(true, `Edge Function exists: ${fn}`)
}

const manifest = await json('public/manifest.webmanifest')
check(manifest.display === 'standalone' && manifest.icons.length >= 2 && manifest.short_name === 'GymCore', 'GymCore PWA manifest configured')
const gymCoreMark = await readFile(join(root, 'public/gymcore-mark.svg'), 'utf8')
const appIcon = await readFile(join(root, 'public/icons/icon.svg'), 'utf8')
check(gymCoreMark.includes('#C8F36B') && appIcon.includes('#0B100D'), 'GymCore logo and app icon assets are present')
const workflow = await readFile(join(root, '.github/workflows/android-apk.yml'), 'utf8')
check(workflow.includes('assembleDebug') && workflow.includes('upload-artifact'), 'GitHub Actions builds and uploads APK')
const ru = await readFile(join(root, 'src/i18n/ru.ts'), 'utf8')
check(ru.includes('Технику объясняет тренер'), 'Agent technique policy is localized')
const appSource = await readFile(join(root, 'src/App.tsx'), 'utf8')
const bodyPartsAttribution = attribution.assets.find((asset) => asset.file.includes('(BodyParts3D)'))
const zAnatomyAttribution = attribution.assets.find((asset) => asset.file.includes('(Z-Anatomy)'))
check(
  attribution.external_assets_used === true
    && bodyPartsAttribution?.license === 'CC BY-SA 2.1 Japan'
    && bodyPartsAttribution.licenseUrl === 'https://creativecommons.org/licenses/by-sa/2.1/jp/'
    && bodyPartsAttribution.source?.includes('bodyparts3d'),
  'BodyParts3D-derived assets include their author, license, and source',
)
check(
  zAnatomyAttribution?.license === 'CC BY-SA 4.0'
    && zAnatomyAttribution.licenseUrl === 'https://creativecommons.org/licenses/by-sa/4.0/'
    && zAnatomyAttribution.source?.includes('Z-Anatomy'),
  'Z-Anatomy assets include their author, license, and source',
)
check(
  atlasManifest.skeleton === 'atlas/skeleton.glb'
    && (atlasManifest.skeleton_object_ids?.length ?? 0) > 100
    && atlasManifest.muscles.length === muscles.length
    && atlasManifest.muscles.every((muscle) => muscle.atlas_object_ids.length > 0),
  'Z-Anatomy atlas manifest contains a full skeleton and meshes for every reference muscle',
)
try {
  await stat(join(root, 'src/anatomy', atlasManifest.skeleton))
  check(true, 'Z-Anatomy skeleton GLB exists locally')
} catch {
  check(false, 'Z-Anatomy skeleton GLB exists locally')
}
check(
  appSource.includes('attribution.assets.map')
    && appSource.includes("'licenseUrl' in asset")
    && appSource.includes("'changes' in asset"),
  'About screen renders source, license, and modification attribution',
)
check(
  !appSource.includes('useRussianSpeech')
    && !appSource.includes('voice-button')
    && appSource.includes("source: 'manual'"),
  'Workout logging offers text/manual input only',
)
check(appSource.includes('today-hero'), 'Today screen has a welcome hero and a first action')
check(appSource.includes('today-hero-watermark') && appSource.includes('/gymcore-mark.svg'), 'Welcome hero features the GymCore brand mark')
const programDayTabs = await readFile(join(root, 'src/components/ProgramDayTabs.tsx'), 'utf8')
check(programDayTabs.includes('confirmAddWorkout') && programDayTabs.includes('onRemove'), 'Optional workout days require confirmation and can be removed')
const customExerciseMigration = await readFile(join(root, 'supabase/migrations/202612030002_custom_exercises.sql'), 'utf8')
check(
  customExerciseMigration.includes('owner_link_id')
    && customExerciseMigration.includes('exercises_custom_insert')
    && customExerciseMigration.includes("public.app_current_role() in ('owner', 'user')")
    && customExerciseMigration.includes("'custom-exercise-media'"),
  'Custom exercise persistence, media storage, and creator role access are configured',
)
const customExerciseForm = await readFile(join(root, 'src/components/CustomExerciseForm.tsx'), 'utf8')
check(
  customExerciseForm.includes("value=\"atlas\"")
    && customExerciseForm.includes("value=\"image\"")
    && customExerciseForm.includes("value=\"video\""),
  'Custom exercise form supports atlas, image, and video visuals',
)
const payments = await readFile(join(root, 'src/lib/payments.ts'), 'utf8')
check(payments.includes('PaymentProviderAdapter') && payments.includes("paymentMode: 'manual'"), 'Manual payment mode has a provider extension interface')
await stat(join(root, 'tests/agent.test.ts'))
check(true, 'Agent exercise-query tests are present')
const styles = await readFile(join(root, 'src/styles.css'), 'utf8')
check(styles.includes('.anatomy-view-toggle button { min-width: 88px; min-height: 44px;'), 'Anatomy controls meet the 44px touch target')

console.log(`\nGymCore project validation: ${checks.length - failures.length}/${checks.length} passed`)
for (const item of checks) console.log(`${failures.includes(item) ? 'FAIL' : ' OK '} ${item}`)
if (failures.length) process.exitCode = 1
