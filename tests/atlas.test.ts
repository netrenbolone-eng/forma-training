import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { NodeIO } from '@gltf-transform/core'
import manifest from '../src/anatomy/atlas/manifest.json'
import { findMuscleById } from '../src/lib/atlas'

const atlasDirectory = resolve(process.cwd(), 'src/anatomy/atlas')
const io = new NodeIO()

async function readModel(path: string) {
  const bytes = await readFile(resolve(atlasDirectory, path))
  return io.readBinary(new Uint8Array(bytes))
}

function getModelBounds(document: Awaited<ReturnType<typeof readModel>>) {
  const bounds: [number, number][] = [[Infinity, -Infinity], [Infinity, -Infinity], [Infinity, -Infinity]]
  const primitives = document.getRoot().listMeshes().flatMap((mesh) => mesh.listPrimitives())

  for (const primitive of primitives) {
    const positions = primitive.getAttribute('POSITION')?.getArray()
    if (!positions) continue
    for (let index = 0; index < positions.length; index += 1) {
      const axis = index % 3
      bounds[axis][0] = Math.min(bounds[axis][0], positions[index])
      bounds[axis][1] = Math.max(bounds[axis][1], positions[index])
    }
  }

  return { bounds, primitiveCount: primitives.length }
}

function countThreadArtifacts(document: Awaited<ReturnType<typeof readModel>>) {
  const primitives = document.getRoot().listMeshes().flatMap((mesh) => mesh.listPrimitives())
  return primitives.filter((primitive) => {
    const positions = primitive.getAttribute('POSITION')?.getArray()
    if (!positions?.length) return false
    const bounds: [number, number][] = [[Infinity, -Infinity], [Infinity, -Infinity], [Infinity, -Infinity]]
    for (let index = 0; index < positions.length; index += 3) {
      for (let axis = 0; axis < 3; axis += 1) {
        bounds[axis][0] = Math.min(bounds[axis][0], positions[index + axis])
        bounds[axis][1] = Math.max(bounds[axis][1], positions[index + axis])
      }
    }
    const dimensions = bounds.map(([min, max]) => max - min).sort((a, b) => a - b)
    return dimensions[0] < 0.004 && dimensions[1] < 0.004 && dimensions[2] > 0.1
  }).length
}

describe('Z-Anatomy / BodyParts3D anatomy atlas', () => {
  it('resolves a tapped atlas muscle to its anatomy description', () => {
    const pectoralis = findMuscleById('pectoralis-major')
    expect(pectoralis?.name_ru).toBe('Большая грудная')
    expect(pectoralis?.function).toContain('приведение')
  })

  it('ships a full skeleton and correctly aligned exercise muscle meshes', async () => {
    expect(manifest.skeleton).toBe('atlas/skeleton.glb')
    const [skeleton, chest] = await Promise.all([
      readModel('skeleton.glb'),
      readModel('pectoralis-major.glb'),
    ])
    const skeletonModel = getModelBounds(skeleton)
    const chestModel = getModelBounds(chest)

    expect(skeletonModel.primitiveCount).toBeGreaterThan(100)
    expect(skeletonModel.bounds[1][1] - skeletonModel.bounds[1][0]).toBeGreaterThan(1.8)
    expect(countThreadArtifacts(skeleton)).toBe(0)
    expect(chestModel.primitiveCount).toBeGreaterThan(1)
    chestModel.bounds.forEach(([min, max], axis) => {
      expect(min).toBeGreaterThanOrEqual(skeletonModel.bounds[axis][0] - 0.01)
      expect(max).toBeLessThanOrEqual(skeletonModel.bounds[axis][1] + 0.01)
    })
  })

  it('ships a normalized GLB for every reference muscle group', async () => {
    const availableMuscles = manifest.muscles.filter((muscle) => muscle.atlas_object_ids.length > 0)
    const models = await Promise.all(availableMuscles.map((muscle) => readModel(muscle.glb.replace(/^atlas\//, ''))))

    expect(availableMuscles).toHaveLength(28)
    expect(models).toHaveLength(manifest.muscles.length)
    models.forEach((model) => {
      const { bounds, primitiveCount } = getModelBounds(model)
      expect(primitiveCount).toBeGreaterThan(0)
      bounds.forEach(([min, max]) => {
        expect(min).toBeGreaterThanOrEqual(-1.01)
        expect(max).toBeLessThanOrEqual(1.01)
      })
    })
  })

  it('keeps mirrored abdominal muscle surfaces facing outward', async () => {
    const rectus = await readModel('rectus-abdominis.glb')
    const primitives = rectus.getRoot().listMeshes().flatMap((mesh) => mesh.listPrimitives())
    expect(primitives).toHaveLength(2)

    primitives.forEach((primitive) => {
      const positions = primitive.getAttribute('POSITION')?.getArray()
      const normals = primitive.getAttribute('NORMAL')?.getArray()
      expect(positions).toBeDefined()
      expect(normals).toBeDefined()
      if (!positions || !normals) return

      let anteriorZ = -Infinity
      for (let index = 2; index < positions.length; index += 3) {
        anteriorZ = Math.max(anteriorZ, positions[index])
      }

      let anteriorNormalZ = -Infinity
      for (let index = 2; index < positions.length; index += 3) {
        if (Math.abs(positions[index] - anteriorZ) < 1e-5) {
          anteriorNormalZ = Math.max(anteriorNormalZ, normals[index])
        }
      }
      expect(anteriorNormalZ).toBeGreaterThan(0.5)
    })
  })
})
