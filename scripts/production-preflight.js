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

function collectHtml(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) return collectHtml(full);
    return entry.isFile() && entry.name.endsWith('.html') ? [full] : [];
  });
}
const htmlFiles = collectHtml(path.join(root, 'public'));
let missingAssets = 0;
let inlineScripts = 0;
let inlineStyleBlocks = 0;
let inlineStyleAttributes = 0;

for (const file of htmlFiles) {
  const html = read(path.relative(root, file));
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

if (!missingAssets) report(ok, 'PASS', `Local asset references checked across ${htmlFiles.length} HTML pages, including nested wallet pages.`);
const serverSource = read('server.js');
const crypto = require('node:crypto');
let unapprovedInlineBlocks = 0;
for (const file of htmlFiles) {
  const html = read(path.relative(root, file));
  for (const kind of ['script', 'style']) {
    const pattern = kind === 'script'
      ? /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi
      : /<style\b([^>]*)>([\s\S]*?)<\/style\s*>/gi;
    for (const match of html.matchAll(pattern)) {
      if (kind === 'script' && /\bsrc\s*=/i.test(match[1])) continue;
      if (!match[2].trim()) continue;
      const hash = crypto.createHash('sha256').update(match[2]).digest('base64');
      if (!serverSource.includes(`sha256-${hash}`)) {
        unapprovedInlineBlocks += 1;
        report(errors, 'FAIL', `${path.relative(root, file)} contains an inline ${kind} block not allowlisted by CSP.`);
      }
    }
  }
}
if (unapprovedInlineBlocks === 0) report(ok, 'PASS', `All ${inlineScripts} inline script block(s) and ${inlineStyleBlocks} style block(s) match CSP hash allowlists.`);
if (inlineStyleAttributes) {
  if (/styleSrcAttr:\s*\[\s*["']'unsafe-inline'["']/.test(serverSource))
    report(warnings, 'WARN', `${inlineStyleAttributes} inline style attribute(s) remain temporarily allowed; migrate them to CSS classes to remove style-src-attr unsafe-inline.`);
  else report(errors, 'FAIL', 'Inline style attributes exist but CSP does not explicitly account for them.');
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
