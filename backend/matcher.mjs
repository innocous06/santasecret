import crypto from "node:crypto";

export function shuffle(list) {
  const arr = [...list];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function buildForbiddenMap(exclusions) {
  const map = new Map();
  const add = (a, b) => {
    if (!map.has(a)) map.set(a, new Set());
    map.get(a).add(b);
  };
  for (const ex of exclusions) {
    add(ex.userA, ex.userB);
    if (ex.bidirectional) {
      add(ex.userB, ex.userA);
    }
  }
  return map;
}

export function isEdgeAllowed(giver, receiver, forbiddenMap) {
  if (!giver || !receiver || giver === receiver) return false;
  const blocked = forbiddenMap.get(giver);
  return !(blocked && blocked.has(receiver));
}

export function runBipartiteMatching(givers, receivers, forbiddenMap) {
  if (givers.length !== receivers.length) {
    return {
      ok: false,
      reason: `Mismatched counts: ${givers.length} givers and ${receivers.length} receivers.`,
    };
  }
  if (givers.length === 0) {
    return { ok: true, matching: new Map() };
  }

  const receiverSet = new Set(receivers);
  const adj = new Map();
  const inDegree = new Map(receivers.map((r) => [r, 0]));

  for (const g of givers) {
    const allowed = [];
    for (const r of receivers) {
      if (receiverSet.has(r) && isEdgeAllowed(g, r, forbiddenMap)) {
        allowed.push(r);
        inDegree.set(r, inDegree.get(r) + 1);
      }
    }
    if (allowed.length === 0) {
      return {
        ok: false,
        reason: "At least one participant has no valid recipient after applying exclusions.",
      };
    }
    adj.set(g, shuffle(allowed));
  }

  for (const [, deg] of inDegree) {
    if (deg === 0) {
      return {
        ok: false,
        reason: "At least one participant cannot be assigned to any giver after applying exclusions.",
      };
    }
  }

  // Randomized Kuhn's augmenting-path algorithm.
  const matchReceiverToGiver = new Map();
  const orderedGivers = shuffle(givers);

  const tryAugment = (giver, visited) => {
    for (const receiver of adj.get(giver)) {
      if (visited.has(receiver)) continue;
      visited.add(receiver);
      const currentOwner = matchReceiverToGiver.get(receiver);
      if (currentOwner === undefined || tryAugment(currentOwner, visited)) {
        matchReceiverToGiver.set(receiver, giver);
        return true;
      }
    }
    return false;
  };

  for (const giver of orderedGivers) {
    const visited = new Set();
    if (!tryAugment(giver, visited)) {
      return {
        ok: false,
        reason: "No valid assignment satisfies all exclusions without self-matches. Remove an exclusion or add a participant.",
      };
    }
  }

  const matching = new Map();
  for (const [receiver, giver] of matchReceiverToGiver) {
    matching.set(giver, receiver);
  }
  return { ok: true, matching };
}

export function computeDraw(activeMemberIds, exclusions) {
  if (activeMemberIds.length < 2) {
    return {
      ok: false,
      reason: "At least 2 active participants are required to run a draw.",
    };
  }
  const forbiddenMap = buildForbiddenMap(exclusions);
  return runBipartiteMatching(activeMemberIds, activeMemberIds, forbiddenMap);
}

/**
 * 3-tier blind dropout recovery.
 * activeMemberIds: IDs of currently active members INCLUDING dropoutId (who is being removed).
 * assignments: Array of { giverId, receiverId, giftBought, reassignedFlag }.
 * Returns either { ok: false, reason } or:
 * {
 *   ok: true,
 *   strategyUsed: "direct-splice" | "protected-2-swap" | "partial-rematch",
 *   affectedCount: number,
 *   updatedAssignments: [{ giverId, receiverId, reassignedFlag }],
 *   removedGiverId: string
 * }
 */
export function computeDropoutRecovery({
  dropoutId,
  activeMemberIds,
  exclusions,
  assignments,
}) {
  const assignByGiver = new Map();
  const assignByReceiver = new Map();
  for (const a of assignments) {
    assignByGiver.set(a.giverId, a);
    assignByReceiver.set(a.receiverId, a);
  }

  const giverOfD = assignByReceiver.get(dropoutId);
  const dAssignment = assignByGiver.get(dropoutId);
  if (!giverOfD || !dAssignment) {
    return {
      ok: false,
      reason: "Active assignment edges for the dropped-out participant are missing.",
    };
  }

  const remainingMembers = activeMemberIds.filter((id) => id !== dropoutId);
  if (remainingMembers.length < 2) {
    return {
      ok: false,
      reason: "Cannot repair dropout: fewer than 2 active participants would remain.",
    };
  }

  if (giverOfD.giftBought) {
    return {
      ok: false,
      reason: "Cannot auto-repair: the giver assigned to the dropped-out participant already marked their gift as bought.",
    };
  }

  const forbiddenMap = buildForbiddenMap(exclusions);
  const giverA = giverOfD.giverId;
  const receiverB = dAssignment.receiverId;

  // Special case: giverA === receiverB (a 2-cycle A <-> D). Direct splice is invalid (self-match).
  // Tier 1: Direct splice A -> B.
  if (isEdgeAllowed(giverA, receiverB, forbiddenMap)) {
    return {
      ok: true,
      strategyUsed: "direct-splice",
      affectedCount: 1,
      removedGiverId: dropoutId,
      updatedAssignments: [
        { giverId: giverA, receiverId: receiverB, reassignedFlag: true },
      ],
    };
  }

  // Tier 2: Protected 2-swap with an unbought giver C -> X so A -> X and C -> B.
  const swapCandidates = shuffle(
    assignments.filter(
      (a) =>
        !a.giftBought &&
        a.giverId !== dropoutId &&
        a.giverId !== giverA &&
        a.receiverId !== dropoutId &&
        a.receiverId !== giverA &&
        a.receiverId !== receiverB
    )
  );

  for (const cand of swapCandidates) {
    const giverC = cand.giverId;
    const receiverX = cand.receiverId;
    if (
      isEdgeAllowed(giverA, receiverX, forbiddenMap) &&
      isEdgeAllowed(giverC, receiverB, forbiddenMap)
    ) {
      return {
        ok: true,
        strategyUsed: "protected-2-swap",
        affectedCount: 2,
        removedGiverId: dropoutId,
        updatedAssignments: [
          { giverId: giverA, receiverId: receiverX, reassignedFlag: true },
          { giverId: giverC, receiverId: receiverB, reassignedFlag: true },
        ],
      };
    }
  }

  // Tier 3: Re-match only unbought givers and unmatched receivers.
  const lockedGivers = new Set();
  const lockedReceivers = new Set();
  for (const a of assignments) {
    if (a.giverId === dropoutId || a.receiverId === dropoutId) continue;
    if (a.giftBought) {
      lockedGivers.add(a.giverId);
      lockedReceivers.add(a.receiverId);
    }
  }

  const unboughtGivers = remainingMembers.filter((id) => !lockedGivers.has(id));
  const unmatchedReceivers = remainingMembers.filter((id) => !lockedReceivers.has(id));
  const rematch = runBipartiteMatching(unboughtGivers, unmatchedReceivers, forbiddenMap);

  if (!rematch.ok) {
    return {
      ok: false,
      reason: `Cannot repair dropout without breaking bought gifts or exclusions: ${rematch.reason}`,
    };
  }

  const updatedAssignments = [];
  for (const [g, newR] of rematch.matching) {
    const prev = assignByGiver.get(g);
    if (!prev || prev.receiverId !== newR) {
      updatedAssignments.push({ giverId: g, receiverId: newR, reassignedFlag: true });
    }
  }

  return {
    ok: true,
    strategyUsed: "partial-rematch",
    affectedCount: updatedAssignments.length,
    removedGiverId: dropoutId,
    updatedAssignments,
  };
}
