import test from "node:test";
import assert from "node:assert/strict";
import { computeDraw, computeDropoutRecovery, buildForbiddenMap, isEdgeAllowed } from "./matcher.mjs";

function verifyValidMatching(members, exclusions, matching) {
  const forbidden = buildForbiddenMap(exclusions);
  assert.equal(matching.size, members.length, "Every member must be a giver");
  const seenReceivers = new Set();
  for (const g of members) {
    const r = matching.get(g);
    assert.ok(r, `Giver ${g} must have a receiver`);
    assert.notEqual(g, r, `Self-match detected for ${g}`);
    assert.ok(isEdgeAllowed(g, r, forbidden), `Excluded edge used: ${g} -> ${r}`);
    assert.ok(!seenReceivers.has(r), `Duplicate receiver: ${r}`);
    seenReceivers.add(r);
  }
  assert.equal(seenReceivers.size, members.length, "Every member must be a receiver");
}

function applyRecovery(assignments, recovery) {
  const map = new Map(assignments.map((a) => [a.giverId, { ...a }]));
  map.delete(recovery.removedGiverId);
  for (const upd of recovery.updatedAssignments) {
    const prev = map.get(upd.giverId);
    assert.ok(prev, `Updated giver ${upd.giverId} must exist`);
    assert.equal(prev.giftBought, false, `Must never mutate bought giver ${upd.giverId}`);
    map.set(upd.giverId, { ...prev, receiverId: upd.receiverId, reassignedFlag: upd.reassignedFlag });
  }
  return [...map.values()];
}

test("computeDraw produces valid matching for 6-city group with exclusions", () => {
  const members = ["aarav", "diya", "kabir", "meera", "rohan", "ananya"];
  const exclusions = [
    { userA: "aarav", userB: "diya", bidirectional: true },
    { userA: "kabir", userB: "meera", bidirectional: true },
  ];
  for (let i = 0; i < 20; i++) {
    const res = computeDraw(members, exclusions);
    assert.equal(res.ok, true, res.reason);
    verifyValidMatching(members, exclusions, res.matching);
  }
});

test("computeDraw returns clear failure when exclusions make draw impossible", () => {
  const members = ["a", "b", "c"];
  const exclusions = [
    { userA: "a", userB: "b", bidirectional: false },
    { userA: "a", userB: "c", bidirectional: false },
  ];
  const res = computeDraw(members, exclusions);
  assert.equal(res.ok, false);
  assert.match(res.reason, /no valid recipient/i);
});

test("dropout tier 1: direct splice A -> B", () => {
  const members = ["a", "b", "c", "d"];
  const assignments = [
    { giverId: "a", receiverId: "d", giftBought: false, reassignedFlag: false },
    { giverId: "d", receiverId: "b", giftBought: false, reassignedFlag: false },
    { giverId: "b", receiverId: "c", giftBought: true, reassignedFlag: false },
    { giverId: "c", receiverId: "a", giftBought: false, reassignedFlag: false },
  ];
  const rec = computeDropoutRecovery({
    dropoutId: "d",
    activeMemberIds: members,
    exclusions: [],
    assignments,
  });
  assert.equal(rec.ok, true);
  assert.equal(rec.strategyUsed, "direct-splice");
  assert.equal(rec.affectedCount, 1);
  const next = applyRecovery(assignments, rec);
  const m = new Map(next.map((x) => [x.giverId, x.receiverId]));
  verifyValidMatching(["a", "b", "c"], [], m);
  assert.equal(m.get("b"), "c");
});

test("dropout tier 2: protected 2-swap avoids excluded A -> B and bought givers", () => {
  const members = ["a", "d", "b", "c", "x"];
  const exclusions = [{ userA: "a", userB: "b", bidirectional: false }];
  const assignments = [
    { giverId: "a", receiverId: "d", giftBought: false, reassignedFlag: false },
    { giverId: "d", receiverId: "b", giftBought: false, reassignedFlag: false },
    { giverId: "b", receiverId: "a", giftBought: true, reassignedFlag: false },
    { giverId: "c", receiverId: "x", giftBought: false, reassignedFlag: false },
    { giverId: "x", receiverId: "c", giftBought: true, reassignedFlag: false },
  ];
  const rec = computeDropoutRecovery({
    dropoutId: "d",
    activeMemberIds: members,
    exclusions,
    assignments,
  });
  assert.equal(rec.ok, true);
  assert.equal(rec.strategyUsed, "protected-2-swap");
  assert.equal(rec.affectedCount, 2);
  const next = applyRecovery(assignments, rec);
  const m = new Map(next.map((x) => [x.giverId, x.receiverId]));
  verifyValidMatching(["a", "b", "c", "x"], exclusions, m);
  assert.equal(m.get("b"), "a");
  assert.equal(m.get("x"), "c");
});

test("dropout tier 3: partial rematch when direct splice and 2-swap are blocked", () => {
  const t3Members = ["a", "d", "b", "c", "e"];
  const t3Excl = [
    { userA: "a", userB: "b", bidirectional: false },
    { userA: "c", userB: "b", bidirectional: false },
  ];
  const t3Assign = [
    { giverId: "a", receiverId: "d", giftBought: false, reassignedFlag: false },
    { giverId: "d", receiverId: "b", giftBought: false, reassignedFlag: false },
    { giverId: "b", receiverId: "c", giftBought: true, reassignedFlag: false },
    { giverId: "c", receiverId: "e", giftBought: false, reassignedFlag: false },
    { giverId: "e", receiverId: "a", giftBought: false, reassignedFlag: false },
  ];
  const rec = computeDropoutRecovery({
    dropoutId: "d",
    activeMemberIds: t3Members,
    exclusions: t3Excl,
    assignments: t3Assign,
  });
  assert.equal(rec.ok, true, rec.reason);
  assert.equal(rec.strategyUsed, "partial-rematch");
  assert.equal(rec.affectedCount, 3);
  const next = applyRecovery(t3Assign, rec);
  const m = new Map(next.map((x) => [x.giverId, x.receiverId]));
  verifyValidMatching(["a", "b", "c", "e"], t3Excl, m);
  assert.equal(m.get("b"), "c");
});

test("dropout returns error cleanly when recovery is impossible under locked gifts", () => {
  const members = ["a", "d", "b", "c"];
  const exclusions = [{ userA: "a", userB: "b", bidirectional: false }];
  const assignments = [
    { giverId: "a", receiverId: "d", giftBought: false, reassignedFlag: false },
    { giverId: "d", receiverId: "b", giftBought: false, reassignedFlag: false },
    { giverId: "b", receiverId: "c", giftBought: true, reassignedFlag: false },
    { giverId: "c", receiverId: "a", giftBought: true, reassignedFlag: false },
  ];
  const rec = computeDropoutRecovery({
    dropoutId: "d",
    activeMemberIds: members,
    exclusions,
    assignments,
  });
  assert.equal(rec.ok, false);
  assert.match(rec.reason, /cannot repair dropout/i);
});

test("dropout refuses repair when giver assigned to dropped-out member already bought gift", () => {
  const members = ["a", "b", "c", "d"];
  const assignments = [
    { giverId: "a", receiverId: "d", giftBought: true, reassignedFlag: false },
    { giverId: "d", receiverId: "b", giftBought: false, reassignedFlag: false },
    { giverId: "b", receiverId: "c", giftBought: false, reassignedFlag: false },
    { giverId: "c", receiverId: "a", giftBought: false, reassignedFlag: false },
  ];
  const rec = computeDropoutRecovery({
    dropoutId: "d",
    activeMemberIds: members,
    exclusions: [],
    assignments,
  });
  assert.equal(rec.ok, false);
  assert.match(rec.reason, /already marked their gift as bought/i);
});

test("dropout handles 2-cycle A <-> D via tier 2 or 3 without self-match", () => {
  const members = ["a", "d", "b", "c"];
  const assignments = [
    { giverId: "a", receiverId: "d", giftBought: false, reassignedFlag: false },
    { giverId: "d", receiverId: "a", giftBought: false, reassignedFlag: false },
    { giverId: "b", receiverId: "c", giftBought: false, reassignedFlag: false },
    { giverId: "c", receiverId: "b", giftBought: false, reassignedFlag: false },
  ];
  const rec = computeDropoutRecovery({
    dropoutId: "d",
    activeMemberIds: members,
    exclusions: [],
    assignments,
  });
  assert.equal(rec.ok, true, rec.reason);
  assert.notEqual(rec.strategyUsed, "direct-splice");
  const next = applyRecovery(assignments, rec);
  const m = new Map(next.map((x) => [x.giverId, x.receiverId]));
  verifyValidMatching(["a", "b", "c"], [], m);
});
