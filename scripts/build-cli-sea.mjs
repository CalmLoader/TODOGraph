#!/usr/bin/env node
/**
 * Builds the standalone zero-Node-dependency Win64 console CLI:
 *   1. Bundles cli/index.ts into a single CommonJS file with esbuild.
 *   2. Generates a Node SEA preparation blob.
 *   3. Copies node.exe to dist/todograph.exe and strips any Authenticode
 *      signature (Node SEA requires an unsigned executable to inject into).
 *   4. Injects the SEA blob with postject.
 *   5. Smoke-tests the produced executable against a temporary data dir.
 */
import { execFileSync, spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import * as esbuild from 'esbuild';
import postject from 'postject';

const { inject } = postject;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outCliDir = path.join(root, 'out', 'cli');
const bundlePath = path.join(outCliDir, 'todograph.cjs');
const seaConfigPath = path.join(outCliDir, 'sea-config.json');
const blobPath = path.join(outCliDir, 'sea-prep.blob');
const distDir = path.join(root, 'dist');
const exePath = path.join(distDir, process.platform === 'win32' ? 'todograph.exe' : 'todograph');
const SEA_FUSE = 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2';

function log(message) {
  console.log(`[build-cli-sea] ${message}`);
}

/**
 * Clears the PE OptionalHeader security directory entry (Authenticode
 * signature location) without external tools. Node's SEA injection requires
 * an unsigned base executable on Windows.
 */
function stripAuthenticodeSignature(filePath) {
  const buffer = fs.readFileSync(filePath);
  if (buffer.length < 64 || buffer.readUInt16LE(0) !== 0x5a4d) {
    return false;
  }
  const peOffset = buffer.readUInt32LE(0x3c);
  if (
    peOffset + 24 > buffer.length ||
    buffer.toString('ascii', peOffset, peOffset + 4) !== 'PE\0\0'
  ) {
    return false;
  }
  const coffOffset = peOffset + 4;
  const sizeOfOptionalHeader = buffer.readUInt16LE(coffOffset + 16);
  const optionalOffset = coffOffset + 20;
  if (sizeOfOptionalHeader < 2) return false;
  const magic = buffer.readUInt16LE(optionalOffset);
  let dataDirectoryOffset;
  if (magic === 0x20b) {
    dataDirectoryOffset = optionalOffset + 112; // PE32+
  } else if (magic === 0x10b) {
    dataDirectoryOffset = optionalOffset + 96; // PE32
  } else {
    return false;
  }
  const securityEntryOffset = dataDirectoryOffset + 4 * 8;
  if (securityEntryOffset + 8 > optionalOffset + sizeOfOptionalHeader) {
    return false;
  }
  const securityDirectoryOffset = buffer.readUInt32LE(securityEntryOffset);
  const securityDirectorySize = buffer.readUInt32LE(securityEntryOffset + 4);
  if (securityDirectoryOffset === 0 && securityDirectorySize === 0) {
    return false;
  }
  buffer.writeUInt32LE(0, securityEntryOffset);
  buffer.writeUInt32LE(0, securityEntryOffset + 4);
  fs.writeFileSync(filePath, buffer);
  return true;
}

async function buildBundle() {
  fs.mkdirSync(outCliDir, { recursive: true });
  log('Bundling cli/index.ts with esbuild...');
  await esbuild.build({
    entryPoints: [path.join(root, 'cli', 'index.ts')],
    outfile: bundlePath,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node24',
    legalComments: 'none',
    logLevel: 'warning'
  });
  if (!fs.existsSync(bundlePath)) {
    throw new Error('esbuild did not produce out/cli/todograph.cjs');
  }
}

function buildSeaBlob() {
  log('Creating Node SEA preparation blob...');
  const config = {
    main: path.relative(root, bundlePath).replace(/\\/g, '/'),
    output: path.relative(root, blobPath).replace(/\\/g, '/'),
    disableExperimentalSEAWarning: true,
    useCodeCache: true,
    useSnapshot: false
  };
  fs.writeFileSync(seaConfigPath, `${JSON.stringify(config, null, 2)}\n`, 'utf-8');
  execFileSync(process.execPath, ['--experimental-sea-config', seaConfigPath], {
    cwd: root,
    stdio: 'inherit'
  });
  if (!fs.existsSync(blobPath)) {
    throw new Error('Node did not produce out/cli/sea-prep.blob');
  }
}

async function buildExecutable() {
  fs.mkdirSync(distDir, { recursive: true });
  log(`Copying ${process.execPath} -> ${path.relative(root, exePath)}`);
  fs.copyFileSync(process.execPath, exePath);

  if (process.platform === 'win32') {
    const stripped = stripAuthenticodeSignature(exePath);
    log(
      stripped
        ? 'Stripped Authenticode signature directory from copied node.exe.'
        : 'Copied node.exe has no Authenticode signature entry to strip.'
    );
  }

  log('Injecting SEA blob with postject...');
  const blob = fs.readFileSync(blobPath);
  await inject(exePath, 'NODE_SEA_BLOB', blob, {
    sentinelFuse: SEA_FUSE,
    overwrite: true
  });
  log(`Executable written: ${path.relative(root, exePath)}`);
}

function smokeTest() {
  log('Running SEA smoke test (--help + status --json) against a temp data dir...');
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'todograph-sea-smoke-'));
  try {
    const help = spawnSync(exePath, ['--help'], { encoding: 'utf-8', cwd: root });
    if (help.error) throw help.error;
    if (help.status !== 0 || !help.stdout.includes('TODOGraph CLI')) {
      throw new Error(
        `SEA --help smoke test failed (status ${help.status}): ${help.stderr || help.stdout}`
      );
    }

    const status = spawnSync(exePath, ['status', '--json', '--data-dir', tempDir], {
      encoding: 'utf-8',
      cwd: root,
      env: { ...process.env, TODOGRAPH_USER_DATA_DIR: tempDir }
    });
    if (status.error) throw status.error;
    if (status.status !== 0) {
      throw new Error(
        `SEA status smoke test failed (status ${status.status}): ${status.stderr || status.stdout}`
      );
    }
    const parsed = JSON.parse(status.stdout);
    if (!parsed.ok || parsed.mode !== 'offline' || typeof parsed.revision !== 'string') {
      throw new Error(`Unexpected SEA status response: ${status.stdout}`);
    }
    log(
      `Smoke test passed: status --json returned mode=${parsed.mode}, revision=${parsed.revision}`
    );
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

async function main() {
  const nodeMajor = Number(process.versions.node.split('.')[0]);
  if (!Number.isInteger(nodeMajor) || nodeMajor < 24) {
    throw new Error(
      `Node.js 24+ is required to build the standalone CLI (current: ${process.versions.node}).`
    );
  }
  await buildBundle();
  buildSeaBlob();
  await buildExecutable();
  smokeTest();
  log('done.');
}

main().catch((error) => {
  console.error(`[build-cli-sea] FAILED: ${error instanceof Error ? error.stack : String(error)}`);
  process.exitCode = 1;
});