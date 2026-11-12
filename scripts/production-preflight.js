#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const errors = [];
const warnings = [];
const ok = [];

function exists(relativePath) {
  return fs.existsSync(path.join(root, relativePath));
}

function read(relativePath) {
  return fs.readFileSync(path.join(root, relativePath), 'utf8');
}

function report(list, label, message) {
  list.push(message);
  console.log(`${label} ${message}`);
}

console.log('\nTwin-Ring production preflight\n');

if (!exists('package.json')) {
  report(errors, 'FAIL', 'package.json is missing.');
} else {
  const pkg = JSON.parse(read('package.json'));
  const major = Number(String(pkg.engines?.node || '').match(/\d+/)?.[0] || 0);
  if (major && major < 20) report(errors, 'FAIL', `Node.js >=20 is required; package.json declares ${pkg.engines.node}.`);
  else report(ok, 'PASS', `Node engine requirement: ${pkg.engines?.node || 'not declared'}.`);
}

for (const [name, value] of [['DATABASE_URL', process.env.DATABASE_URL], ['SESSION_SECRET', process.env.SESSION_SECRET]]) {
  if (!value) report(errors, 'FAIL', `${name} is not configured.`);
  else report(ok, 'PASS', `${name} is configured.`);
}

if (process.env.SESSION_SECRET && process.env.SESSION_SECRET.length < 32) {
  report(errors, 'FAIL', 'SESSION_SECRET must contain at least 32 characters.');
}

const htmlFiles = fs.readdirSync(path.join(root, 'public'))
  .filter((name) => name.endsWith('.html'))
  .map((name) => path.join('public', name));
let missingAssets = 0;
let inlineScripts = 0;
let inlineStyleBlocks = 0;
let inlineStyleAttributes = 0;

for (const file of htmlFiles) {
  const html = read(file);
  const assetRefs = [
    ...html.matchAll(/<(?:script|link)\b[^>]*(?:src|href)=["']([^"']+)["'][^>]*>/gi)
  ];
  for (const match of assetRefs) {
    const ref = match[1];
    if (!ref.startsWith('/') || ref.startsWith('//')) continue;
    const localPath = path.join('public', ref.replace(/^\//, '').split(/[?#]/)[0]);
    if (!exists(localPath)) {
      missingAssets += 1;
      report(errors, 'FAIL', `${file} references missing asset ${ref}.`);
    }
  }
  inlineScripts += [...html.matchAll(/<script\b(?![^>]*\bsrc\s*=)[^>]*>/gi)].length;
  inlineStyleBlocks += [...html.matchAll(/<style\b/gi)].length;
  inlineStyleAttributes += [...html.matchAll(/\sstyle\s*=/gi)].length;
}

if (!missingAssets) report(ok, 'PASS', `Local asset references checked across ${htmlFiles.length} top-level HTML pages.`);
if (inlineScripts || inlineStyleBlocks || inlineStyleAttributes) {
  report(warnings, 'WARN', `CSP migration still needed: ${inlineScripts} inline script block(s), ${inlineStyleBlocks} style block(s), ${inlineStyleAttributes} style attribute(s) found. Keep strict CSP and externalize these before tightening browser enforcement.`);
} else {
  report(ok, 'PASS', 'No inline scripts, style blocks, or style attributes found in top-level HTML pages.');
}

for (const file of ['server.js', 'src/services/database.js', 'src/services/game-engine.js', 'src/services/wallet-accounting.js']) {
  if (exists(file)) report(ok, 'PASS', `${file} is present.`);
  else report(errors, 'FAIL', `${file} is missing.`);
}

console.log('\nSummary');
console.log(`  PASS: ${ok.length}`);
console.log(`  WARN: ${warnings.length}`);
console.log(`  FAIL: ${errors.length}`);
if (errors.length) {
  console.error('\nPreflight failed. Resolve the failures before deploying.');
  process.exitCode = 1;
} else {
  console.log('\nStatic preflight passed. Warnings still require review; this is not a substitute for integration or security testing.');
}
