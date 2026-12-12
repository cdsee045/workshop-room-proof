import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { mountKnowledgeImageV5 } from '@knolo/core';
import { read, put } from '../lab.mjs';
import { validate, evidence, decide, neighbors, solve, checkProof } from '../match.mjs';

const image = mountKnowledgeImageV5(readFileSync('proof/workshops.v5'));
const receipt = (name) => read('proof/' + name + '.receipt.json').receipt;
const fixture = (name) => evidence(image, receipt(name), name);

test('every workshop has an option in both cases, one seat changes feasibility', () => {
  const yes = fixture('lantern');
  const no = fixture('harbor');
  for (const data of [yes, no]) {
    for (const choices of neighbors(data).values()) assert(choices.length > 0);
  }
  assert.equal(solve(yes).verdict, 'feasible');
  assert.deepEqual(solve(no), {
    verdict: 'impossible',
    workshops: ['inks', 'marbling', 'stencils'],
    rooms: ['atrium', 'bay'],
  });
  no.rooms.find((r) => r.id === 'cove').seats++;
  assert.deepEqual(no, yes);
});

test('one missing byte changes the decision even with the same three hits', () => {
  const full = receipt('harbor');
  const clipped = receipt('clipped');
  assert.deepEqual(clipped.queryResult, full.queryResult);
  assert.deepEqual(clipped.authorization, full.authorization);
  const expected = structuredClone(full.returned);
  const scope = image.objects.find(
    (o) => o.meta.path === 'skills/harbor-scope/SKILL.md'
  );
  const range = expected.find((r) => r.objectId === scope.id);
  assert.equal(range.end, 366);
  range.end--;
  assert.deepEqual(clipped.returned, expected);
  assert.equal(decide(image, full, 'harbor').verdict, 'impossible');
  assert.equal(decide(image, clipped, 'harbor').verdict, 'abstain');
});

test('replay checks the requested plan and rejects a changed answer', (t) => {
  const dir = mkdtempSync(resolve('.replay-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const file of [
    'workshops.v5',
    'pin.json',
    'harbor.receipt.json',
    'harbor.result.json',
  ]) {
    copyFileSync(join('proof', file), join(dir, file));
  }
  const replay = () =>
    execFileSync(process.execPath, ['run.mjs', '--verify', dir], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  assert.match(replay().trim(), /^harbor record-and-replay .*impossible.*$/);
  const file = join(dir, 'harbor.result.json');
  const report = read(file);
  report.proof.rooms.pop();
  put(file, report);
  assert.throws(replay, (err) => err.status > 0 && /AssertionError/.test(err.stderr));
});

test('no fallback to source files or to other hits in the image', () => {
  const r = receipt('lantern');
  for (const edit of [
    (x) => x.returned.pop(),
    (x) => x.returned[0].end--,
    (x) => {
      x.returned[0].start++;
    },
    (x) => {
      x.authorization.decision = 'deny';
    },
    (x) => {
      x.stateRoot = 'wrong';
    },
    (x) => {
      // Simulate an internally consistent hit list from mixed cases.
      const foreign = receipt('harbor').returned[0];
      x.returned[0] = foreign;
      x.authorization.allowedHits[0].objectId = foreign.objectId;
    },
  ]) {
    const copy = structuredClone(r);
    edit(copy);
    assert.equal(decide(image, copy, 'lantern').verdict, 'abstain');
  }
  assert.equal(decide(image, receipt('short'), 'harbor').verdict, 'abstain');
});

test('unknown rules, missing rows, duplicates and ambiguous quantities fail closed', () => {
  const rows = fixture('harbor');
  const scope = read('data/harbor-scope.json').rows;
  for (const edit of [
    (x) => x.rooms.pop(),
    (x) => x.workshops.push(x.workshops[0]),
    (x) => {
      x.workshops[0].people = '18';
    },
    (x) => {
      x.rooms[0].seats = 0;
    },
    (x) => {
      x.workshops[0].needs.push('sink');
    },
    (x) => {
      x.scope.rule.roomsPerWorkshop = 2;
    },
    (x) => {
      x.rooms[0].unavailable = true;
    },
  ]) {
    const data = structuredClone({ ...rows, scope });
    edit(data);
    assert.throws(() => validate(data));
  }
});

test('the independent checker rejects reused rooms and forged Hall deficits', () => {
  const yes = fixture('lantern'),
    no = fixture('harbor');
  const fake = solve(yes);
  fake.assignment.inks = fake.assignment.stencils;
  assert.throws(() => checkProof(yes, fake));
  assert.throws(() => checkProof(no, solve(yes)));
  assert.throws(() => checkProof(yes, solve(no)));
  const incomplete = solve(no);
  incomplete.rooms.pop();
  assert.throws(() => checkProof(no, incomplete));
  const equal = solve(no);
  equal.workshops.pop();
  assert.throws(() => checkProof(no, equal));
});

test('every 3 by 3 graph agrees with a six-permutation oracle', () => {
  // Each workshop requests its own unique feature. A room's feature list
  // encodes one column of the adjacency matrix. The oracle uses bits only.
  const ids = ['a', 'b', 'c'];
  const permutations = [
    [0, 1, 2],
    [0, 2, 1],
    [1, 0, 2],
    [1, 2, 0],
    [2, 0, 1],
    [2, 1, 0],
  ];
  for (let mask = 0; mask < 512; mask++) {
    const bit = (i, j) => Boolean(mask & (1 << (i * 3 + j)));
    const data = {
      workshops: ids.map((id) => ({ id, people: 1, needs: [id] })),
      rooms: ids.map((id, j) => ({
        id,
        seats: 1,
        has: ids.filter((_, i) => bit(i, j)),
      })),
    };
    const oracle = permutations.some((p) => p.every((j, i) => bit(i, j)));
    const proof = solve(data);
    assert.equal(proof.verdict === 'feasible', oracle, 'graph ' + mask);
    checkProof(data, proof);
  }
});
