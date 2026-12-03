#!/usr/bin/env node
/**
 * Convert the Z-Anatomy FBX skeleton and muscle models into local, aligned GLBs.
 *
 * Source files are pinned to the PC-Version commit recorded in process-atlas.mjs.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Accessor, Document, NodeIO, Primitive } from '@gltf-transform/core';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE_DIR = join(ROOT, '.atlas-tmp', 'z-anatomy');
const MUSCLE_SOURCE = join(SOURCE_DIR, 'MuscularSystem100.fbx');
const SKELETON_SOURCE = join(SOURCE_DIR, 'SkeletalSystem100.fbx');
const OUTPUT_DIR = join(ROOT, 'src', 'anatomy', 'atlas');
const MANIFEST_PATH = join(OUTPUT_DIR, 'manifest.json');
const io = new NodeIO();
const loader = new FBXLoader();

const normalizeName = (name) => name
  .replace(/[_\s]+/g, ' ')
  .replace(/[()]/g, ' ')
  .replace(/\s+/g, ' ')
  .trim()
  .toLowerCase()
  .replace(/([a-z])([lr])$/, '$1');

const MUSCLE_RULES = [
  [/^(?:clavicular head of |sternocostal head of |abdominal part of )?pectoralis major muscle$/, 'pectoralis-major'],
  [/^clavicular part of deltoid muscle$/, 'deltoid-anterior'],
  [/^acromial part of deltoid muscle$/, 'deltoid-lateral'],
  [/^scapular spinal part of deltoid muscle$/, 'deltoid-posterior'],
  [/^(?:long head of |short head of )?biceps brachii$/, 'biceps-brachii'],
  [/^brachialis muscle$/, 'brachialis'],
  [/^rectus abdominis muscle$/, 'rectus-abdominis'],
  [/^external abdominal oblique muscle$/, 'external-oblique'],
  [/^internal abdominal oblique muscle$/, 'obliques-internal'],
  [/^serratus anterior muscle$/, 'serratus-anterior'],
  [/^(?:rectus femoris|vastus (?:lateralis|medialis|intermedius)) muscle$/, 'quadriceps'],
  [/^adductor (?:brevis|longus|magnus|minimus)$/, 'adductors'],
  [/^tibialis anterior muscle$/, 'tibialis-anterior'],
  [/^latissimus dorsi muscle$/, 'latissimus-dorsi'],
  [/^(?:ascending|transverse|descending) part of trapezius muscle$/, 'trapezius'],
  [/^rhomboid (?:major|minor) muscle$/, 'rhomboids'],
  [/^(?:long|lateral|medial) head of triceps brachii$/, 'triceps-brachii'],
  [/^(?:iliocostalis (?:thoracis|lumborum|colli)|longissimus (?:thoracis|colli|capitis)|spinalis(?: thoracis)?) muscle$/, 'erector-spinae'],
  [/^gluteus maximus muscle$/, 'gluteus-maximus'],
  [/^gluteus medius muscle$/, 'gluteus-medius'],
  [/^(?:long head of |short head of )?biceps femoris|^(?:semi(?:tendinosus|membranosus)) muscle$/, 'hamstrings'],
  [/^(?:medial|lateral) head of gastrocnemius$/, 'gastrocnemius'],
  [/^soleus muscle$/, 'soleus'],
  [/^teres major muscle$/, 'teres-major'],
  [/^infraspinatus muscle$/, 'infraspinatus'],
  [/^(?:flexor carpi (?:radialis|ulnaris)|flexor digitorum (?:profundus|superficialis)|flexor pollicis longus|palmaris longus)(?: muscle)?$/, 'forearm-flexors'],
  [/^(?:extensor carpi (?:radialis (?:longus|brevis)|ulnaris)|extensor digitorum|extensor digiti minimi|extensor indicis|extensor pollicis (?:longus|brevis))(?: muscle)?$/, 'forearm-extensors'],
  [/^(?:psoas major|iliacus)(?: muscle)?$/, 'iliopsoas'],
];

const SKELETON_NAME = /\b(?:bone|bones|vertebra|rib|sternum|clavicle|scapula|humerus|radius|ulna|femur|tibia|fibula|patella|pelvis|sacrum|coccyx|skull|cranial|mandible|maxilla|phalanx|metacarpal|metatarsal|carpal|tarsal|cuneiform|talus|calcaneus|navicular|cuboid|hyoid)\b/i;
const SKELETON_EXCLUSION = /\b(?:muscle|cartilage|disk|plate|ligament|tendon|artery|vein|nerve|bursa|fascia|sheath)\b/i;

function log(message) {
  console.log(`[${new Date().toISOString()}] ${message}`);
}

function mapNameToMuscleId(name) {
  const normalized = normalizeName(name);
  for (const [pattern, id] of MUSCLE_RULES) {
    if (pattern.test(normalized)) return id;
  }
  return null;
}

function loadFbx(path) {
  if (!existsSync(path)) {
    throw new Error(`Z-Anatomy source file is missing: ${path}. Run the atlas download step first.`);
  }
  const bytes = readFileSync(path);
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const root = loader.parse(buffer, '');
  root.updateMatrixWorld(true);
  return root;
}

function copyWorldGeometry(mesh) {
  const geometry = mesh.geometry.clone();
  geometry.applyMatrix4(mesh.matrixWorld);
  for (const attribute of Object.keys(geometry.attributes)) {
    if (attribute !== 'position') geometry.deleteAttribute(attribute);
  }
  geometry.clearGroups();
  if (mesh.matrixWorld.determinant() < 0) {
    if (geometry.index) {
      for (let index = 0; index < geometry.index.count; index += 3) {
        const second = geometry.index.getX(index + 1);
        geometry.index.setX(index + 1, geometry.index.getX(index + 2));
        geometry.index.setX(index + 2, second);
      }
      geometry.index.needsUpdate = true;
    } else {
      const positions = geometry.attributes.position;
      const second = new THREE.Vector3();
      const third = new THREE.Vector3();
      for (let index = 0; index < positions.count; index += 3) {
        second.fromBufferAttribute(positions, index + 1);
        third.fromBufferAttribute(positions, index + 2);
        positions.setXYZ(index + 1, third.x, third.y, third.z);
        positions.setXYZ(index + 2, second.x, second.y, second.z);
      }
      positions.needsUpdate = true;
    }
  }
  geometry.computeBoundingBox();
  return geometry;
}

function collectModelMeshes(root, predicate) {
  const meshes = [];
  root.traverse((object) => {
    if (!(object instanceof THREE.Mesh) || !object.geometry.attributes.position || !predicate(object.name)) return;
    meshes.push({ name: object.name, geometry: copyWorldGeometry(object) });
  });
  return meshes;
}

function normalizeForGltf(root) {
  const bounds = new THREE.Box3().setFromObject(root);
  if (bounds.isEmpty()) throw new Error('No usable anatomy meshes were found.');

  const center = bounds.getCenter(new THREE.Vector3());
  const size = bounds.getSize(new THREE.Vector3());
  const maxDimension = Math.max(size.x, size.y, size.z);
  if (!Number.isFinite(maxDimension) || maxDimension <= 0) throw new Error('Anatomy bounds are invalid.');

  return new THREE.Matrix4()
    .makeScale(2 / maxDimension, 2 / maxDimension, 2 / maxDimension)
    .multiply(new THREE.Matrix4().makeTranslation(-center.x, -center.y, -center.z));
}

function isThreadArtifact(geometry) {
  geometry.computeBoundingBox();
  if (!geometry.boundingBox) return false;
  const dimensions = geometry.boundingBox.getSize(new THREE.Vector3()).toArray().sort((a, b) => a - b);
  return dimensions[0] < 0.004 && dimensions[1] < 0.004 && dimensions[2] > 0.1;
}

async function writeGlb(meshes, name, normalization) {
  const doc = new Document();
  doc.createBuffer();
  const gltfMesh = doc.createMesh().setName(name);
  const material = doc.createMaterial()
    .setBaseColorFactor([0.75, 0.75, 0.75, 1])
    .setMetallicFactor(0)
    .setRoughnessFactor(0.85);

  let primitiveCount = 0;
  let removedThreadArtifacts = 0;
  for (const source of meshes) {
    let geometry = source.geometry.clone();
    geometry.applyMatrix4(normalization);
    const weldedGeometry = mergeVertices(geometry, 1e-4);
    geometry.dispose();
    geometry = weldedGeometry;
    if (name === 'skeleton' && isThreadArtifact(geometry)) {
      geometry.dispose();
      removedThreadArtifacts += 1;
      continue;
    }
    geometry.computeVertexNormals();

    const positions = geometry.attributes.position.array;
    const normals = geometry.attributes.normal?.array;
    const indices = geometry.index?.array;
    const primitive = doc.createPrimitive()
      .setAttribute('POSITION', doc.createAccessor().setType(Accessor.Type.VEC3).setArray(new Float32Array(positions)))
      .setMode(Primitive.Mode.TRIANGLES)
      .setMaterial(material);

    if (normals) {
      primitive.setAttribute('NORMAL', doc.createAccessor().setType(Accessor.Type.VEC3).setArray(new Float32Array(normals)));
    }
    if (indices) {
      const indexArray = indices instanceof Uint32Array ? new Uint32Array(indices) : new Uint16Array(indices);
      primitive.setIndices(doc.createAccessor().setType(Accessor.Type.SCALAR).setArray(indexArray));
    }

    gltfMesh.addPrimitive(primitive);
    geometry.dispose();
    primitiveCount += 1;
  }

  if (primitiveCount === 0) throw new Error(`No meshes matched ${name}.`);
  const node = doc.createNode().setName(name).setMesh(gltfMesh);
  const scene = doc.createScene().setName(name).addChild(node);
  doc.getRoot().setDefaultScene(scene);
  const bytes = await io.writeBinary(doc);
  writeFileSync(join(OUTPUT_DIR, `${name}.glb`), Buffer.from(bytes));
  log(`Wrote ${name}.glb: ${primitiveCount} meshes, ${(bytes.byteLength / 1024).toFixed(0)} KB`);
  if (removedThreadArtifacts) log(`Removed ${removedThreadArtifacts} detached thread-like primitives from ${name}.glb.`);
}

async function main() {
  mkdirSync(OUTPUT_DIR, { recursive: true });
  const muscleRoot = loadFbx(MUSCLE_SOURCE);
  const skeletonRoot = loadFbx(SKELETON_SOURCE);

  const muscleMeshes = new Map();
  const sourceMuscles = collectModelMeshes(muscleRoot, () => true);
  for (const mesh of sourceMuscles) {
    const muscleId = mapNameToMuscleId(mesh.name);
    if (!muscleId) {
      mesh.geometry.dispose();
      continue;
    }
    const group = muscleMeshes.get(muscleId) ?? [];
    group.push(mesh);
    muscleMeshes.set(muscleId, group);
  }

  const skeletonMeshes = collectModelMeshes(
    skeletonRoot,
    (name) => SKELETON_NAME.test(normalizeName(name)) && !SKELETON_EXCLUSION.test(normalizeName(name)),
  );
  if (!skeletonMeshes.length) throw new Error('No skeletal meshes matched the Z-Anatomy model names.');

  const manifest = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8'));
  const missingMuscles = manifest.muscles.filter((muscle) => !muscleMeshes.get(muscle.muscle_id)?.length);
  if (missingMuscles.length) {
    throw new Error(`No Z-Anatomy meshes matched: ${missingMuscles.map((muscle) => muscle.muscle_id).join(', ')}`);
  }

  const combined = new THREE.Group();
  const allMeshes = [...skeletonMeshes, ...muscleMeshes.values()].flat();
  for (const mesh of allMeshes) combined.add(new THREE.Mesh(mesh.geometry));
  combined.updateMatrixWorld(true);
  const normalization = normalizeForGltf(combined);
  combined.traverse((object) => {
    if (object instanceof THREE.Mesh) object.geometry.dispose();
  });

  await writeGlb(skeletonMeshes, 'skeleton', normalization);
  for (const muscle of manifest.muscles) {
    const meshes = muscleMeshes.get(muscle.muscle_id);
    muscle.atlas_object_ids = meshes.map((mesh) => mesh.name);
    await writeGlb(meshes, muscle.muscle_id, normalization);
  }

  const sourceNote = 'Меши SkeletalSystem100.fbx и MuscularSystem100.fbx преобразованы в GLB, приведены к общей системе координат и нормализованы совместно. Из скелета удалены 9 отсоединённых тонких геометрических артефактов. FBX уже использует вертикальную ось Y и переднюю сторону +Z; стороны тела сохранены.';
  manifest.generatedAt = new Date().toISOString();
  manifest.source = {
    title: 'Z-Anatomy / BodyParts3D',
    author: 'Lluís Vinent (Z-Anatomy); The Database Center for Life Science (BodyParts3D)',
    source: 'https://github.com/LluisV/Z-Anatomy/tree/6c7f9016bd5899ac8edafd31b9900c151df42ed6/Resources/Models',
    license: 'CC BY-SA 4.0; CC BY-SA 2.1 Japan',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
    note: sourceNote,
  };
  manifest.additionalSources = [{
    title: 'BodyParts3D',
    author: 'The Database Center for Life Science',
    source: 'https://dbarchive.biosciencedbc.jp/en/bodyparts3d/',
    license: 'CC BY-SA 2.1 Japan',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/2.1/jp/',
  }];
  manifest.skeleton = 'atlas/skeleton.glb';
  manifest.skeleton_object_ids = skeletonMeshes.map((mesh) => mesh.name);
  writeFileSync(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`);

  const attribution = {
    title: 'Z-Anatomy / BodyParts3D',
    authors: ['Lluís Vinent (Z-Anatomy)', 'The Database Center for Life Science (BodyParts3D)'],
    source: manifest.source.source,
    additionalSources: manifest.additionalSources,
    licenses: [
      { name: 'CC BY-SA 4.0', url: 'https://creativecommons.org/licenses/by-sa/4.0/' },
      { name: 'CC BY-SA 2.1 Japan', url: 'https://creativecommons.org/licenses/by-sa/2.1/jp/' },
    ],
    note: sourceNote,
    convertedAt: new Date().toISOString(),
    skeletonMeshCount: skeletonMeshes.length,
    muscleGroupCount: manifest.muscles.length,
  };
  writeFileSync(join(OUTPUT_DIR, 'ATTRIBUTION.json'), `${JSON.stringify(attribution, null, 2)}\n`);
  log(`Z-Anatomy atlas conversion completed: ${skeletonMeshes.length} skeletal meshes, ${manifest.muscles.length} muscle groups.`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
