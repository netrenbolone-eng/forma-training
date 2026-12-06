import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'

// Static import-graph check for Edge Functions: every name imported from a local module must be
// exported by that module. Deno only fails at deploy/boot time, so this catches broken functions early.
const root = 'supabase/functions'

function exportsOf(file: string): Set<string> {
  const src = readFileSync(file, 'utf-8')
  const names = new Set<string>()
  for (const m of src.matchAll(/export\s+(?:async\s+)?(?:function|const|let|class|type|interface)\s+([A-Za-z0-9_]+)/g)) names.add(m[1])
  for (const m of src.matchAll(/export\s*\{([^}]+)\}/g)) m[1].split(',').forEach((n) => names.add(n.trim().split(/\s+as\s+/).pop()!))
  return names
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? sourceFiles(join(dir, e.name)) : e.name.endsWith('.ts') ? [join(dir, e.name)] : [])
}

describe('edge function local imports', () => {
  for (const file of sourceFiles(root)) {
    const src = readFileSync(file, 'utf-8')
    for (const m of src.matchAll(/import\s+(?:type\s+)?\{([^}]+)\}\s+from\s+'(\.[^']+)'/g)) {
      const target = join(file, '..', m[2])
      it(`${file.replace(root + '/', '')} -> ${m[2]}`, () => {
        expect(existsSync(target), `missing module ${target}`).toBe(true)
        const available = exportsOf(target)
        const wanted = m[1].split(',').map((n) => n.trim().replace(/^type\s+/, '').split(/\s+as\s+/)[0]).filter(Boolean)
        for (const name of wanted) expect(available.has(name), `${name} is not exported by ${m[2]}`).toBe(true)
      })
    }
  }
})
