const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const root = path.join(__dirname, '..');
const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');

function htmlFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? htmlFiles(full) : (entry.name.endsWith('.html') ? [full] : []);
  });
}

test('every shipped inline script and style block is explicitly hash-allowlisted by CSP', () => {
  for (const file of htmlFiles(path.join(root, 'public'))) {
    const html = fs.readFileSync(file, 'utf8');
    for (const kind of ['script', 'style']) {
      const regex = kind === 'script'
        ? /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi
        : /<style\b([^>]*)>([\s\S]*?)<\/style\s*>/gi;
      for (const match of html.matchAll(regex)) {
        if (kind === 'script' && /\bsrc\s*=/i.test(match[1])) continue;
        if (!match[2].trim()) continue;
        const hash = crypto.createHash('sha256').update(match[2]).digest('base64');
        assert.ok(server.includes(`sha256-${hash}`), `${path.relative(root, file)} has an unapproved inline ${kind} block`);
      }
    }
  }
  assert.match(server, /scriptSrcAttr:\s*\["'none'"\]/);
});

test('deposit UTR schema installs a normalized unique index for pending and approved requests', () => {
  for (const file of ['src/routes/wallet.js', 'src/routes/admin.js']) {
    const source = fs.readFileSync(path.join(root, file), 'utf8');
    assert.match(source, /deposit_requests_utr_active_uq/);
    assert.match(source, /lower\(btrim\(utr\)\).*status IN \('pending','approved'\)/s);
    assert.match(source, /GROUP BY lower\(btrim\(utr\)\) HAVING COUNT\(\*\) > 1/);
  }
});

test('deposit principal is credited with 2x wagering and bonus with 4x', () => {
  const accounting = require('../src/services/wallet-accounting');
  assert.equal(accounting.REQUIREMENT_MULTIPLIERS.deposit, 2);
  assert.equal(accounting.REQUIREMENT_MULTIPLIERS.bonus, 4);
  const admin = fs.readFileSync(path.join(root, 'src/routes/admin.js'), 'utf8');
  assert.match(admin, /Number\(row\.amount_vc\)\*2/);
  assert.match(admin, /bonus\*4/);
});
