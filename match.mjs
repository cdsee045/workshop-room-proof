import assert from 'node:assert/strict';

function fields(value, names) {
  assert.deepEqual(
    Object.keys(value).sort(),
    names.split(' ').sort(),
    'unknown or missing field'
  );
}
function unique(xs) {
  return (
    Array.isArray(xs) &&
    xs.every((x) => typeof x === 'string' && /^[a-z][a-z0-9-]*$/.test(x)) &&
    new Set(xs).size === xs.length
  );
}

// The caller must first replay the receipt. Read only its returned byte ranges.
// Refuse a partial record, including a valid JSON prefix of a larger record.
export function evidence(image, receipt, series) {
  assert.equal(receipt.stateRoot, image.stateRoot);
  assert.equal(receipt.query, series);
  assert.equal(receipt.match, 'all');
  assert.equal(receipt.authorization.decision, 'allow');
  const ids = receipt.returned.map((item) => item.objectId);
  assert.deepEqual(
    ids,
    receipt.authorization.allowedHits.map((item) => item.objectId)
  );
  const records = new Map();
  for (const { objectId, start, end } of receipt.returned) {
    const obj = image.objects.find((item) => item.id === objectId);
    assert(obj && obj.kind === 'chunk');
    assert(start === 0 && end === obj.bytes.length, 'truncated source');
    const text = new TextDecoder('utf-8', { fatal: true }).decode(
      obj.bytes.subarray(start, end)
    );
    const row = JSON.parse(text.slice(text.indexOf('\n\n') + 2));
    fields(row, 'series kind rows');
    assert.equal(row.series, series, 'mixed cases');
    assert.equal(obj.meta.path, 'skills/' + series + '-' + row.kind + '/SKILL.md');
    assert(!records.has(row.kind), 'duplicate section');
    records.set(row.kind, row.rows);
  }
  assert.deepEqual(
    [...records.keys()].sort(),
    ['rooms', 'scope', 'workshops'],
    'incomplete evidence'
  );
  return validate(Object.fromEntries(records));
}

export function validate({ scope, workshops, rooms }) {
  fields(scope, 'rule workshops rooms');
  fields(scope.rule, 'slot roomsPerWorkshop workshopsPerRoomLimit capacity equipment');
  assert(typeof scope.rule.slot === 'string' && scope.rule.slot.trim().length > 0);
  assert.equal(scope.rule.roomsPerWorkshop, 1);
  assert.equal(scope.rule.workshopsPerRoomLimit, 1);
  assert.equal(scope.rule.capacity, 'seats >= people');
  assert.equal(scope.rule.equipment, 'every item in needs must appear in has');
  function check(rows, roster, size, feature) {
    assert(unique(roster) && roster.length > 0 && Array.isArray(rows));
    assert.deepEqual(rows.map((x) => x.id).sort(), [...roster].sort(), 'roster mismatch');
    for (const row of rows) {
      fields(row, ['id', size, feature].join(' '));
      assert(Number.isSafeInteger(row[size]) && row[size] > 0 && unique(row[feature]));
    }
  }
  check(workshops, scope.workshops, 'people', 'needs');
  check(rooms, scope.rooms, 'seats', 'has');
  return { workshops, rooms };
}

export function neighbors({ workshops, rooms }) {
  return new Map(
    workshops.map((w) => [
      w.id,
      rooms
        .filter(
          (r) =>
            w.people <= r.seats && w.needs.every((feature) => r.has.includes(feature))
        )
        .map((r) => r.id),
    ])
  );
}

// A failed augmenting search has reached every neighbor of its visited
// workshops. Each reached room already has a distinct owner in that set.
// The unmatched starting workshop supplies the strict deficit.
export function solve(data) {
  const graph = neighbors(data);
  const owner = new Map();
  for (const start of graph.keys()) {
    const visited = new Set();
    const seenRooms = new Set();
    function assign(w) {
      visited.add(w);
      for (const room of graph.get(w)) {
        if (seenRooms.has(room)) continue;
        seenRooms.add(room);
        if (!owner.has(room) || assign(owner.get(room))) {
          owner.set(room, w);
          return true;
        }
      }
      return false;
    }
    if (!assign(start))
      return {
        verdict: 'impossible',
        workshops: [...visited].sort(),
        rooms: [...seenRooms].sort(),
      };
  }
  return {
    verdict: 'feasible',
    assignment: Object.fromEntries([...owner].map(([r, w]) => [w, r])),
  };
}

// Independent checker over the original records. It never invokes the solver.
export function checkProof({ workshops, rooms }, proof) {
  const fits = (w, r) => r.seats >= w.people && !w.needs.some((n) => !r.has.includes(n));
  if (proof.verdict === 'feasible') {
    fields(proof, 'verdict assignment');
    assert.deepEqual(
      Object.keys(proof.assignment).sort(),
      workshops.map((w) => w.id).sort()
    );
    assert(unique(Object.values(proof.assignment)), 'a room was reused');
    for (const w of workshops) {
      const r = rooms.find((x) => x.id === proof.assignment[w.id]);
      assert(r && fits(w, r), 'ineligible room');
    }
  } else {
    fields(proof, 'verdict workshops rooms');
    assert.equal(proof.verdict, 'impossible');
    assert(unique(proof.workshops) && unique(proof.rooms));
    const subset = workshops.filter((w) => proof.workshops.includes(w.id));
    assert.equal(subset.length, proof.workshops.length);
    const union = rooms.filter((r) => subset.some((w) => fits(w, r))).map((r) => r.id);
    assert.deepEqual(union.sort(), [...proof.rooms].sort(), 'incomplete neighborhood');
    assert(union.length < subset.length, 'no Hall deficit');
  }
}

export function decide(image, receipt, series) {
  let records;
  try {
    records = evidence(image, receipt, series);
  } catch {
    return { verdict: 'abstain', reason: 'Incomplete or inconsistent evidence' };
  }
  const proof = solve(records);
  checkProof(records, proof);
  return proof;
}
