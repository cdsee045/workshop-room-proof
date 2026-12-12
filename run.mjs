import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, copyFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { mountKnowledgeImageV5 } from '@knolo/core';
import { isolated, read, put, sha } from './lab.mjs';
import { decide } from './match.mjs';

const option = process.argv[2];
assert([undefined, '--write', '--verify', '--plan'].includes(option));
const custom = option === '--plan';
const [source, series, requested = '3'] = process.argv.slice(3);
if (custom) {
  assert(
    source && series && /^[a-z]{3,32}$/.test(series) && /^[1-3]$/.test(requested),
    'Usage: npm run plan -- data lantern [1|2|3]'
  );
}
const work = mkdtempSync(resolve('.replay-'));
const { build, cli, withMcp } = isolated(work);
const scenarios = custom
  ? [{ name: series, query: series, limit: Number(requested) }]
  : [
      { name: 'lantern', query: 'lantern', limit: 3, expected: 'feasible' },
      { name: 'harbor', query: 'harbor', limit: 3, expected: 'impossible' },
      { name: 'short', query: 'harbor', limit: 2, expected: 'abstain' },
    ];

function replay(dir, scenario, live) {
  const { name, query, limit, expected } = scenario;
  const bundle = join(dir, name + '.receipt.json');
  const pack = join(dir, 'workshops.v5');
  const pin = read(join(dir, 'pin.json'));
  const image = mountKnowledgeImageV5(readFileSync(pack));
  assert.deepEqual(pin, { sha256: sha(pack), stateRoot: image.stateRoot });
  const verified = JSON.parse(cli('receipt', 'verify', bundle, '--pack', pack));
  const citation = JSON.parse(cli('receipt', 'cite', bundle, '--pack', pack));
  assert.equal(verified.ok, true);
  assert.equal(verified.integrity, 'record-and-replay');
  assert.equal(verified.decision, 'allow');
  assert.equal(verified.redactedCaller, true);
  assert.equal(verified.byteSha256, pin.sha256);
  assert.equal(verified.stateRoot, pin.stateRoot);
  assert.equal(citation.bundleSha256, 'sha256-' + sha(bundle));
  const { receipt } = read(bundle);
  assert.equal(receipt.queryResult.plan.limit, limit);
  assert.equal(receipt.hitCount, limit);
  assert.deepEqual(receipt.queryResult.plan.textQuery.terms, [
    { text: query, phrase: false },
  ]);
  if (live) {
    assert.deepEqual(
      live.hits.map((h) => h.objectId),
      receipt.returned.map((h) => h.objectId)
    );
    for (const hit of live.hits) {
      const obj = image.objects.find((o) => o.id === hit.objectId);
      assert.equal(hit.excerpt, Buffer.from(obj.bytes).toString('utf8'));
    }
  }
  const proof = decide(image, receipt, query);
  if (expected) assert.equal(proof.verdict, expected);
  const report = { verified, citation, proof };
  if (live) put(join(dir, name + '.result.json'), report);
  else assert.deepEqual(read(join(dir, name + '.result.json')), report);
  console.log(name, verified.integrity, JSON.stringify(proof));
}

async function capture() {
  const pin = custom ? build(source, series) : build();
  console.log(pin);
  await withMcp(async (call) => {
    const status = await call('knolo_verify', { imageId: 'workshops' });
    assert.equal(status.results[0].valid, true);
    assert.equal(status.results[0].stateRoot, pin.stateRoot);
    for (const scenario of scenarios) {
      const { name, query, limit } = scenario;
      const live = await call('knolo_search', { imageIds: ['workshops'], query, limit });
      assert.equal(live.receipts.length, 1);
      cli(
        'receipt',
        'export',
        live.receipts[0].receiptId,
        '--config',
        'server.json',
        '--out',
        name + '.receipt.json',
        '--redact'
      );
      replay(work, scenario, live);
    }
  });
  if (custom) {
    const dir = mkdtempSync('plan-' + series + '-');
    copyResults(dir);
    console.log('Saved in', dir);
    return;
  }
  // Alter a returned query hit and require CLI rejection even though the pin is untouched.
  const changed = read(join(work, 'harbor.receipt.json'));
  changed.receipt.queryResult.hits[0].objectId = 'sha256-' + '0'.repeat(64);
  put(join(work, 'bad.json'), changed);
  assert.throws(
    () => cli('receipt', 'verify', 'bad.json', '--pack', 'workshops.v5'),
    (err) => err.status > 0 && /receipt|result|query|proof/i.test(err.stderr)
  );
  console.log('Modified query rejected.');
  if (option === '--write') {
    mkdirSync('proof', { recursive: true });
    copyResults('proof');
  } else {
    assert.deepEqual(
      pin,
      read('proof/pin.json'),
      'source differs from the published pin'
    );
  }
}
function copyResults(dir) {
  const files = [
    'workshops.v5',
    'policy.json',
    'pin.json',
    ...scenarios.flatMap(({ name }) => [name + '.receipt.json', name + '.result.json']),
  ];
  for (const file of files) copyFileSync(join(work, file), join(dir, file));
}
try {
  if (option !== '--verify') await capture();
  if (!custom && option !== '--write')
    for (const scenario of scenarios) replay(resolve('proof'), scenario);
} finally {
  rmSync(work, { recursive: true, force: true });
}
