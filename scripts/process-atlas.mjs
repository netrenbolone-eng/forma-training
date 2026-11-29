#!/usr/bin/env node
/**
 * BodyParts3D -> GLB processing script for FORMA 3D Atlas.
 *
 * License: CC Attribution 4.0 International
 * Source: https://dbarchive.biosciencedbc.jp/en/bodyparts3d/
 * Attribution: "BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International"
 *
 * Usage:
 *   node scripts/process-atlas.mjs [--download] [--map] [--convert-glb]
 *
 * Run in Cloud Shell or cloud runner. Requires network access to BodyParts3D.
 */

import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, basename, extname, dirname } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { URL, fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const ATLAS_DIR = join(ROOT, 'src', 'anatomy', 'atlas');
const TMP_DIR = join(ROOT, '.atlas-tmp');

const BP3D_ISA_OBJ_ZIP = 'https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/isa_BP3D_4.0_obj_99.zip';
const BP3D_ISA_PARTS = 'https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/isa_parts_list_e.txt';

const ATTRIBUTION = {
  title: 'BodyParts3D',
  author: 'The Database Center for Life Science',
  source: 'https://dbarchive.biosciencedbc.jp/en/bodyparts3d/',
  license: 'CC Attribution 4.0 International',
  licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
  note: 'Anatomical 3D models from BodyParts3D database. Left/right pairs merged into logical muscle IDs.'
};

function log(msg) {
  console.log(`[${new Date().toISOString()}] ${msg}`);
}

async function downloadFile(url, dest) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Download failed: ${url} (${response.status})`);
  mkdirSync(dirname(dest), { recursive: true });
  const file = createWriteStream(dest);
  await pipeline(response.body, file);
  log(`Downloaded: ${dest}`);
}

async function ensureDirs() {
  mkdirSync(ATLAS_DIR, { recursive: true });
  mkdirSync(TMP_DIR, { recursive: true });
}

function normalizeMuscleName(name) {
  return name
    .toLowerCase()
    .replace(/_(l|r|left|right)$/i, '')
    .replace(/-(left|right)$/i, '')
    .replace(/_(left|right)$/i, '')
    .replace(/\s*\(left\)\s*/i, '')
    .replace(/\s*\(right\)\s*/i, '')
    .replace(/\s*\[left\]\s*/i, '')
    .replace(/\s*\[right\]\s*/i, '')
    .replace(/[_\-\s]+/g, '-')
    .replace(/[^a-z0-9\-]/g, '');
}

function buildMuscleIdMap(muscles) {
  const map = new Map();
  for (const m of muscles) {
    const key = normalizeMuscleName(m.name_latin);
    map.set(key, m.id);
    map.set(m.id.toLowerCase(), m.id);
  }
  return map;
}

async function download() {
  await ensureDirs();
  log('Downloading BodyParts3D IS-A Tree OBJ (136 MB)...');
  await downloadFile(BP3D_ISA_OBJ_ZIP, join(TMP_DIR, 'bp3d-isa.zip'));
  log('Downloading parts list...');
  await downloadFile(BP3D_ISA_PARTS, join(TMP_DIR, 'isa_parts_list_e.txt'));
  log('Download complete.');
}

async function convert() {
  log('Building muscle manifest...');
  const musclesRaw = readFileSync(join(ROOT, 'src', 'anatomy', 'muscles.json'), 'utf8');
  const muscles = JSON.parse(musclesRaw);

  const partsPath = join(TMP_DIR, 'isa_parts_list_e.txt');
  let partsText = '';
  if (existsSync(partsPath)) {
    partsText = readFileSync(partsPath, 'utf8');
  }

  const idMap = buildMuscleIdMap(muscles);

  const manifest = {
    source: ATTRIBUTION,
    generatedAt: new Date().toISOString(),
    muscles: [],
  };

  for (const m of muscles) {
    manifest.muscles.push({
      muscle_id: m.id,
      name_ru: m.name_ru,
      name_latin: m.name_latin,
      group: m.group,
      view: m.view,
      origin: m.origin,
      insertion: m.insertion,
      function: m.function,
      atlas_object_ids: [],
      glb: `atlas/${m.id}.glb`,
    });
  }

  writeFileSync(join(ATLAS_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2));
  writeFileSync(join(ATLAS_DIR, 'ATTRIBUTION.json'), JSON.stringify(ATTRIBUTION, null, 2));

  log(`Manifest written: ${ATLAS_DIR}/manifest.json (${manifest.muscles.length} muscles)`);
  log('GLB conversion: run conversion per muscle OBJ file in an environment with Three.js installed.');
}

async function convertGlb() {
  log('GLB conversion requires Three.js GLTFExporter.');
  log('Install: npm install three @gltf-transform/core');
  log('Then run conversion per muscle OBJ file.');
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--download')) await download();
  if (args.includes('--map') || args.length === 0) await convert();
  if (args.includes('--convert-glb')) await convertGlb();
  if (!args.includes('--download') && !args.includes('--map') && !args.includes('--convert-glb')) {
    log('Usage: node scripts/process-atlas.mjs [--download] [--map] [--convert-glb]');
  }
}

await main().catch((err) => {
  console.error(err);
  process.exit(1);
});
