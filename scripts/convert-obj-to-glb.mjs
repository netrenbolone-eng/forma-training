#!/usr/bin/env node
/**
 * BodyParts3D OBJ -> GLB conversion script for FORMA 3D Atlas.
 *
 * License: CC Attribution 4.0 International
 * Source: https://dbarchive.biosciencedbc.jp/en/bodyparts3d/
 * Attribution: "BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International"
 *
 * Usage:
 *   node scripts/convert-obj-to-glb.mjs
 *
 * Requires: npm install three @gltf-transform/core
 */

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, basename, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import * as THREE from 'three';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { Document, Primitive, Accessor, Material, Mesh, NodeIO } from '@gltf-transform/core';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const EXTRACTED_DIR = join(ROOT, '.atlas-tmp', 'extracted', 'isa_BP3D_4.0_obj_99');
const OUTPUT_DIR = join(ROOT, 'src', 'anatomy', 'atlas');

const io = new NodeIO();

function log(msg) {
  console.log(`[${new Date().toISOString()}] ${msg}`);
}

// Ordered mapping: more specific patterns first to avoid false positives.
// Left/right variants are merged into one logical muscle_id.
const NAME_TO_MUSCLE_ID = [
  // Arteries/nerves that contain muscle-like words - EXCLUDE first (word boundaries)
  [/\bartery\b/, null],
  [/\bnerve\b/, null],
  [/\bvein\b/, null],
  [/\blymph\b/, null],
  [/\bduct\b/, null],
  [/\bgland\b/, null],
  [/\btooth\b/, null],
  [/\bgingiva\b/, null],
  [/\beyeball\b/, null],
  [/\bcornea\b/, null],
  [/\blens\b/, null],
  [/\biris\b/, null],
  [/\bretina\b/, null],

  // Chest
  [/pectoralis major|pectoral major|breast/, 'pectoralis-major'],

  // Shoulders / Deltoids (specific parts)
  [/deltoid/, 'deltoid-anterior'],

  // Arms - Biceps brachii (NOT biceps femoris which is hamstring)
  [/biceps brachii/, 'biceps-brachii'],

  // Arms - Brachialis / Coracobrachialis
  [/brachialis/, 'brachialis'],
  [/coracobrachialis/, 'brachialis'],

  // Abs
  [/rectus abdominis|rectus abdominus/, 'rectus-abdominis'],

  // External oblique
  [/external oblique|obliquus externus/, 'external-oblique'],

  // Serratus anterior
  [/serratus anterior/, 'serratus-anterior'],

  // Quadriceps (includes rectus femoris, vastus)
  [/quadriceps|rectus femoris|vastus/, 'quadriceps'],

  // Adductors (NOT adductor hallucis/pollicis which are foot/hand)
  [/adductor (brevis|longus|magnus|minimus)/, 'adductors'],

  // Tibialis anterior
  [/tibialis anterior/, 'tibialis-anterior'],

  // Latissimus dorsi
  [/latissimus dorsi|latissimus/, 'latissimus-dorsi'],

  // Trapezius
  [/trapezius/, 'trapezius'],

  // Rhomboids
  [/rhomboid/, 'rhomboids'],

  // Posterior deltoid
  [/deltoid (posterior|spinal)/, 'deltoid-posterior'],
  [/rear deltoid/, 'deltoid-posterior'],

  // Triceps
  [/triceps brachii|triceps(?! femoral)/, 'triceps-brachii'],

  // Erector spinae
  [/erector spinae/, 'erector-spinae'],

  // Glutes
  [/gluteus maximus/, 'gluteus-maximus'],
  [/gluteus medius/, 'gluteus-medius'],

  // Hamstrings (includes biceps femoris)
  [/biceps femoris|semitendinosus|semimembranosus|hamstring/, 'hamstrings'],

  // Gastrocnemius / Soleus
  [/gastrocnemius/, 'gastrocnemius'],
  [/soleus/, 'soleus'],

  // Teres major
  [/teres major/, 'teres-major'],

  // Infraspinatus
  [/infraspinatus/, 'infraspinatus'],

  // Forearm flexors / extensors
  [/forearm flexor/, 'forearm-flexors'],
  [/forearm extensor/, 'forearm-extensors'],

  // Iliopsoas
  [/iliopsoas|psoas major|iliacus/, 'iliopsoas'],

  // Internal obliques
  [/internal oblique|obliquus internus/, 'obliques-internal'],
];

function getView(muscle_id) {
  const front = ['pectoralis-major', 'deltoid-anterior', 'biceps-brachii', 'brachialis',
    'rectus-abdominis', 'external-oblique', 'serratus-anterior', 'quadriceps', 'adductors',
    'tibialis-anterior', 'iliopsoas'];
  const back = ['latissimus-dorsi', 'trapezius', 'rhomboids', 'deltoid-posterior',
    'triceps-brachii', 'erector-spinae', 'gluteus-maximus', 'gluteus-medius',
    'hamstrings', 'gastrocnemius', 'soleus'];
  if (front.includes(muscle_id)) return 'front';
  if (back.includes(muscle_id)) return 'back';
  return 'front';
}

function mapNameToMuscleId(englishName) {
  const lower = englishName.toLowerCase();
  for (const [pattern, muscleId] of NAME_TO_MUSCLE_ID) {
    if (pattern.test(lower)) return muscleId;
  }
  return null;
}

function parseObjHeader(objContent) {
  const lines = objContent.split('\n');
  let englishName = null;
  let fileId = null;
  for (const line of lines) {
    if (line.startsWith('# File ID :')) {
      fileId = line.split(':')[1]?.trim();
    }
    if (line.startsWith('# English name :')) {
      englishName = line.split(':')[1]?.trim();
    }
  }
  return { fileId, englishName };
}

function threeSceneToGltf(threeScene, muscleId) {
  const doc = new Document();
  doc.createBuffer(); // Ensure at least one buffer resource exists

  const meshes = [];
  threeScene.traverse((child) => {
    if (child.isMesh) {
      meshes.push(child);
    }
  });

  if (meshes.length === 0) return null;

  const gltfMesh = doc.createMesh().setName(muscleId);

  for (const mesh of meshes) {
    const geometry = mesh.geometry;
    if (!geometry.attributes.position) continue;

    const positions = geometry.attributes.position.array;
    const normals = geometry.attributes.normal ? geometry.attributes.normal.array : null;
    const uvs = geometry.attributes.uv ? geometry.attributes.uv.array : null;
    const indices = geometry.index ? geometry.index.array : null;

    const positionAttr = doc.createAccessor()
      .setType(Accessor.Type.VEC3)
      .setArray(new Float32Array(positions));

    const prim = doc.createPrimitive()
      .setAttribute('POSITION', positionAttr)
      .setMode(Primitive.Mode.TRIANGLES);

    if (normals) {
      prim.setAttribute('NORMAL', doc.createAccessor()
        .setType(Accessor.Type.VEC3)
        .setArray(new Float32Array(normals)));
    }

    if (uvs) {
      prim.setAttribute('TEXCOORD_0', doc.createAccessor()
        .setType(Accessor.Type.VEC2)
        .setArray(new Float32Array(uvs)));
    }

    if (indices) {
      prim.setIndices(doc.createAccessor()
        .setType(Accessor.Type.SCALAR)
        .setArray(new Uint16Array(indices)));
    }

    const mat = doc.createMaterial()
      .setBaseColorFactor([0.8, 0.8, 0.8, 1.0])
      .setMetallicFactor(0.1)
      .setRoughnessFactor(0.8);

    prim.setMaterial(mat);
    gltfMesh.addPrimitive(prim);
  }

  const gltfNode = doc.createNode().setName(muscleId);
  gltfNode.setMesh(gltfMesh);

  const gltfScene = doc.createScene().setName(muscleId).addChild(gltfNode);
  doc.getRoot().setDefaultScene(gltfScene);

  return doc;
}

async function convertObjToGlb(objPath) {
  const objContent = readFileSync(objPath, 'utf8');
  const { fileId, englishName } = parseObjHeader(objContent);
  if (!englishName) return null;

  const muscleId = mapNameToMuscleId(englishName);
  if (!muscleId) return null;

  log(`  Converting: ${englishName} -> ${muscleId} (${fileId})`);

  const loader = new OBJLoader();
  const scene = new THREE.Scene();
  await new Promise((resolve, reject) => {
    try {
      const object = loader.parse(objContent);
      scene.add(object);
      resolve();
    } catch (e) {
      reject(e);
    }
  });

  const box = new THREE.Box3().setFromObject(scene);
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const maxDim = Math.max(size.x, size.y, size.z);
  const scale = maxDim > 0 ? 1 / maxDim : 1;
  scene.position.set(-center.x * scale, -center.y * scale, -center.z * scale);
  scene.scale.set(scale, scale, scale);
  scene.updateMatrixWorld();

  const doc = threeSceneToGltf(scene, muscleId);
  if (!doc) return null;

  const glbBytes = await io.writeBinary(doc);
  const glbBuffer = Buffer.from(glbBytes);

  return { muscleId, englishName, fileId, glb: glbBuffer };
}

async function main() {
  mkdirSync(OUTPUT_DIR, { recursive: true });

  const files = readdirSync(EXTRACTED_DIR).filter((f) => f.endsWith('.obj')).sort();
  log(`Found ${files.length} OBJ files`);

  const converted = new Map();
  let convertedCount = 0;
  let skippedCount = 0;

  for (const file of files) {
    const objPath = join(EXTRACTED_DIR, file);
    try {
      const result = await convertObjToGlb(objPath);
      if (!result) {
        skippedCount++;
        continue;
      }

      const existing = converted.get(result.muscleId);
      if (existing) {
        existing.fileIds.push(result.fileId);
        log(`    Merged pair: ${result.fileId}`);
      } else {
        converted.set(result.muscleId, {
          englishName: result.englishName,
          glb: result.glb,
          fileIds: [result.fileId],
        });
      }
      convertedCount++;
    } catch (e) {
      log(`  ERROR converting ${file}: ${e.message}`);
      skippedCount++;
    }
  }

  log(`Converted: ${convertedCount}, Skipped: ${skippedCount}, Unique muscles: ${converted.size}`);

  const manifestRaw = readFileSync(join(OUTPUT_DIR, 'manifest.json'), 'utf8');
  const manifest = JSON.parse(manifestRaw);

  for (const [muscleId, data] of converted.entries()) {
    const glbPath = join(OUTPUT_DIR, `${muscleId}.glb`);
    writeFileSync(glbPath, data.glb);
    log(`  Wrote: ${muscleId}.glb (${(data.glb.length / 1024).toFixed(1)} KB)`);

    const entry = manifest.muscles.find((m) => m.muscle_id === muscleId);
    if (entry) {
      entry.atlas_object_ids = data.fileIds;
      entry.view = getView(muscleId);
    }
  }

  writeFileSync(join(OUTPUT_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2));
  writeFileSync(join(OUTPUT_DIR, 'ATTRIBUTION.json'), JSON.stringify({
    title: 'BodyParts3D',
    author: 'The Database Center for Life Science',
    source: 'https://dbarchive.biosciencedbc.jp/en/bodyparts3d/',
    license: 'CC Attribution 4.0 International',
    licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
    note: '3D models from BodyParts3D database. Left/right pairs merged into logical muscle IDs.',
    convertedAt: new Date().toISOString(),
    muscleCount: converted.size,
  }, null, 2));

  log(`Conversion complete. ${converted.size} GLB files in ${OUTPUT_DIR}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
