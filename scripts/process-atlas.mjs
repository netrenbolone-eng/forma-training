#!/usr/bin/env node
/**
 * Download and convert the pinned Z-Anatomy skeleton and muscle models.
 *
 * Usage:
 *   node scripts/process-atlas.mjs --all
 *   node scripts/process-atlas.mjs --download
 *   node scripts/process-atlas.mjs --convert-glb
 */

import { execFileSync } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE_DIR = join(ROOT, '.atlas-tmp', 'z-anatomy');
const SOURCE_COMMIT = '6c7f9016bd5899ac8edafd31b9900c151df42ed6';
const SOURCE_BASE_URL = `https://raw.githubusercontent.com/LluisV/Z-Anatomy/${SOURCE_COMMIT}/Resources/Models`;
const MODEL_FILES = ['MuscularSystem100.fbx', 'SkeletalSystem100.fbx', 'License.txt'];

function log(message) {
  console.log(`[${new Date().toISOString()}] ${message}`);
}

async function downloadFile(url, destination) {
  const response = await fetch(url);
  if (!response.ok || !response.body) {
    throw new Error(`Download failed: ${url} (HTTP ${response.status})`);
  }
  mkdirSync(dirname(destination), { recursive: true });
  await pipeline(response.body, createWriteStream(destination));
  log(`Downloaded ${destination}`);
}

async function download() {
  mkdirSync(SOURCE_DIR, { recursive: true });
  for (const file of MODEL_FILES) {
    const url = file === 'License.txt'
      ? `${SOURCE_BASE_URL}/${file}`
      : `${SOURCE_BASE_URL}/FBX/${file}`;
    await downloadFile(url, join(SOURCE_DIR, file));
  }
}

function convert() {
  for (const file of MODEL_FILES.slice(0, 2)) {
    const path = join(SOURCE_DIR, file);
    if (!existsSync(path)) {
      throw new Error(`The Z-Anatomy model is missing: ${path}. Run with --download first.`);
    }
  }
  execFileSync(process.execPath, [join(ROOT, 'scripts', 'convert-z-anatomy-to-glb.mjs')], {
    cwd: ROOT,
    stdio: 'inherit',
  });
}

async function main() {
  const args = new Set(process.argv.slice(2));
  if (args.has('--all')) {
    await download();
    convert();
    return;
  }
  if (args.has('--download')) {
    await download();
    return;
  }
  if (args.has('--convert-glb')) {
    convert();
    return;
  }
  if (args.size === 0) {
    log('Usage: node scripts/process-atlas.mjs [--all | --download | --convert-glb]');
  } else {
    throw new Error(`Unsupported atlas option: ${[...args].join(', ')}`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
