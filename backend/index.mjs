import crypto from "node:crypto";
import { CognitoJwtVerifier } from "aws-jwt-verify";
import { computeDraw, computeDropoutRecovery } from "./matcher.mjs";
import { getItem, putItem, queryByPrefix, tableName, transactWrite, updateItem } from "./store.mjs";

const DEMO_MODE = process.env.DEMO_MODE === "true";
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || "*")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

const DEMO_PERSONAS = [
  {
    userId: "demo-aarav",
    name: "Aarav Sharma",
    email: "aarav@example.com",
    city: "Delhi",
    shippingNote: "Leave with security desk, Hauz Khas gate.",
    wishlist: [
      { title: "French press coffee maker", price: 1199, url: "https://example.com/french-press" },
      { title: "Merino wool beanie", price: 899, url: "https://example.com/beanie" },
    ],
  },
  {
    userId: "demo-diya",
    name: "Diya Nair",
    email: "diya@example.com",
    city: "Mumbai",
    shippingNote: "Weekday delivery before 6 PM preferred.",
    wishlist: [
      { title: "Hardcover Sci-Fi anthology", price: 950, url: "https://example.com/scifi-book" },
      { title: "Scented cedar candle", price: 699, url: "https://example.com/cedar-candle" },
    ],
  },
  {
    userId: "demo-kabir",
    name: "Kabir Rao",
    email: "kabir@example.com",
    city: "Bengaluru",
    shippingNote: "Indiranagar 12th Main, call at intercom 204.",
    wishlist: [
      { title: "Single-origin pour over beans", price: 780, url: "https://example.com/coffee-beans" },
      { title: "Mechanical keycap set", price: 1450, url: "https://example.com/keycaps" },
    ],
  },
  {
    userId: "demo-meera",
    name: "Meera Kulkarni",
    email: "meera@example.com",
    city: "Pune",
    shippingNote: "Ring bell once, Kothrud apartment B2.",
    wishlist: [
      { title: "Fountain pen starter kit", price: 1100, url: "https://example.com/fountain-pen" },
      { title: "Dot-grid A5 notebook", price: 499, url: "https://example.com/notebook" },
    ],
  },
  {
    userId: "demo-rohan",
    name: "Rohan Iyer",
    email: "rohan@example.com",
    city: "Chennai",
    shippingNote: "Adyar office reception, Mon-Fri.",
    wishlist: [
      { title: "USB-C braided charging cable", price: 650, url: "https://example.com/cable" },
      { title: "Insulated stainless tumbler", price: 1299, url: "https://example.com/tumbler" },
    ],
  },
  {
    userId: "demo-ananya",
    name: "Ananya Bose",
    email: "ananya@example.com",
    city: "Kolkata",
    shippingNote: "Salt Lake Sector III, ground floor veranda.",
    wishlist: [
      { title: "Darjeeling first flush tea tin", price: 850, url: "https://example.com/tea" },
      { title: "Watercolor pocket travel set", price: 1350, url: "https://example.com/watercolors" },
    ],
  },
];

const DEMO_PERSONA_MAP = new Map(DEMO_PERSONAS.map((p) => [p.userId, p]));

let jwtVerifier = null;
function getJwtVerifier() {
  if (jwtVerifier) return jwtVerifier;
  const userPoolId = process.env.COGNITO_USER_POOL_ID;
  const clientId = process.env.COGNITO_CLIENT_ID;
  if (!userPoolId || !clientId) return null;
  jwtVerifier = CognitoJwtVerifier.create({
    userPoolId,
    tokenUse: "id",
    clientId,
  });
  return jwtVerifier;
}

function corsHeaders(event) {
  const reqOrigin = event.headers?.origin || event.headers?.Origin || "";
  const allowOrigin =
    ALLOWED_ORIGINS.includes("*") || !reqOrigin
      ? "*"
      : ALLOWED_ORIGINS.includes(reqOrigin)
        ? reqOrigin
        : ALLOWED_ORIGINS[0];
  return {
    "content-type": "application/json",
    "access-control-allow-origin": allowOrigin,
    "access-control-allow-methods": "GET,POST,PUT,DELETE,OPTIONS",
    "access-control-allow-headers": "content-type,authorization,x-demo-user",
    "access-control-max-age": "3600",
  };
}

function json(event, statusCode, body) {
  return {
    statusCode,
    headers: corsHeaders(event),
    body: JSON.stringify(body),
  };
}

function parseBody(event) {
  if (!event.body) return {};
  try {
    const raw = event.isBase64Encoded
      ? Buffer.from(event.body, "base64").toString("utf8")
      : event.body;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function getHeader(event, name) {
  const headers = event.headers || {};
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) return v;
  }
  return undefined;
}

async function authenticate(event) {
  const authHeader = getHeader(event, "authorization");
  if (authHeader && authHeader.startsWith("Bearer ")) {
    const token = authHeader.slice(7).trim();
    const verifier = getJwtVerifier();
    if (!verifier) {
      throw { statusCode: 500, message: "Cognito verifier is not configured." };
    }
    try {
      const payload = await verifier.verify(token);
      return {
        userId: String(payload.sub),
        name: String(payload.name || payload["cognito:username"] || payload.email || "Participant"),
        email: String(payload.email || ""),
        isDemo: false,
      };
    } catch {
      throw { statusCode: 401, message: "Invalid or expired Cognito token." };
    }
  }

  if (DEMO_MODE) {
    const demoUserId = getHeader(event, "x-demo-user");
    if (demoUserId) {
      const persona = DEMO_PERSONA_MAP.get(demoUserId.trim());
      if (!persona) {
        throw { statusCode: 401, message: "Unknown demo persona ID." };
      }
      return {
        userId: persona.userId,
        name: persona.name,
        email: persona.email,
        isDemo: true,
      };
    }
  }

  throw { statusCode: 401, message: "Authentication required." };
}

function sanitizeUrl(value) {
  if (!value) return "";
  const trimmed = String(value).trim();
  if (!trimmed) return "";
  try {
    const u = new URL(trimmed);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    return u.toString();
  } catch {
    return null;
  }
}

function validateWishlist(wishlist, budget) {
  if (wishlist === undefined) return { ok: true, items: [] };
  if (!Array.isArray(wishlist)) {
    return { ok: false, message: "Wishlist must be an array." };
  }
  if (wishlist.length > 20) {
    return { ok: false, message: "Wishlist cannot exceed 20 items." };
  }
  const clean = [];
  for (const item of wishlist) {
    const title = String(item?.title || "").trim();
    if (!title || title.length > 120) {
      return { ok: false, message: "Each wishlist item requires a title (1-120 chars)." };
    }
    const price = Number(item?.price);
    if (!Number.isFinite(price) || price < 0) {
      return { ok: false, message: `Invalid price for "${title}".` };
    }
    if (price > budget) {
      return {
        ok: false,
        message: `"${title}" (${price}) exceeds group budget (${budget}).`,
      };
    }
    const url = sanitizeUrl(item?.url);
    if (url === null) {
      return { ok: false, message: `URL for "${title}" must start with http:// or https://.` };
    }
    clean.push({ title, price, url });
  }
  return { ok: true, items: clean };
}

function shortId(bytes = 4) {
  return crypto.randomBytes(bytes).toString("hex");
}

function auditRecord(groupId, eventName, strategyUsed, affectedCount, note) {
  const ts = new Date().toISOString();
  return {
    PK: `GROUP#${groupId}`,
    SK: `AUDIT#${ts}#${shortId(2)}`,
    event: eventName,
    strategyUsed: strategyUsed || null,
    affectedCount: typeof affectedCount === "number" ? affectedCount : 0,
    note: String(note || ""),
    timestamp: ts,
  };
}

function sanitizeInviteCode(raw) {
  const cleaned = String(raw || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, "");
  return cleaned || shortId(3).toUpperCase();
}

export async function handler(event) {
  const method = (event.requestContext?.http?.method || event.httpMethod || "GET").toUpperCase();
  const rawPath = event.rawPath || event.path || "/";
  const path = rawPath.length > 1 && rawPath.endsWith("/") ? rawPath.slice(0, -1) : rawPath;

  if (method === "OPTIONS") {
    return { statusCode: 204, headers: corsHeaders(event), body: "" };
  }

  try {
    // Public metadata endpoints
    if (method === "GET" && path === "/health") {
      return json(event, 200, { ok: true, demoMode: DEMO_MODE });
    }

    if (method === "GET" && path === "/demo/personas") {
      if (!DEMO_MODE) return json(event, 403, { error: "DEMO_MODE is disabled." });
      return json(event, 200, {
        personas: DEMO_PERSONAS.map(({ userId, name, city }) => ({ userId, name, city })),
      });
    }

    // Seed 6-city demo group (only when DEMO_MODE=true)
    if (method === "POST" && path === "/demo/seed") {
      if (!DEMO_MODE) {
        return json(event, 403, { error: "DEMO_MODE is disabled." });
      }
      const groupId = `demo-${shortId(4)}`;
      const inviteCode = `SNOW-${shortId(2).toUpperCase()}`;
      const now = new Date().toISOString();
      const budget = 1500;
      const shipByDate = "2026-12-23";
      const groupName = "Bharat Winter Exchange";
      const organizerId = DEMO_PERSONAS[0].userId;

      const meta = {
        PK: `GROUP#${groupId}`,
        SK: "META",
        groupId,
        name: groupName,
        budget,
        shipByDate,
        inviteCode,
        organizerId,
        status: "OPEN",
        isDemo: true,
        createdAt: now,
      };

      const txItems = [
        { Put: { TableName: tableName(), Item: meta } },
        {
          Put: {
            TableName: tableName(),
            Item: {
              PK: "DEMO#GROUPS",
              SK: `GROUP#${groupId}`,
              groupId,
              name: groupName,
              inviteCode,
              budget,
              shipByDate,
              createdAt: now,
            },
          },
        },
        {
          Put: {
            TableName: tableName(),
            Item: {
              PK: `INVITE#${inviteCode}`,
              SK: `GROUP#${groupId}`,
              groupId,
              name: groupName,
            },
          },
        },
      ];

      for (const p of DEMO_PERSONAS) {
        txItems.push({
          Put: {
            TableName: tableName(),
            Item: {
              PK: `GROUP#${groupId}`,
              SK: `MEMBER#${p.userId}`,
              userId: p.userId,
              name: p.name,
              email: p.email,
              city: p.city,
              shippingNote: p.shippingNote,
              wishlist: p.wishlist,
              active: true,
              droppedAt: null,
              isDemo: true,
              joinedAt: now,
            },
          },
        });
        txItems.push({
          Put: {
            TableName: tableName(),
            Item: {
              PK: `USER#${p.userId}`,
              SK: `GROUP#${groupId}`,
              groupId,
              name: groupName,
              inviteCode,
              budget,
              shipByDate,
              role: p.userId === organizerId ? "organizer" : "member",
              isDemo: true,
              joinedAt: now,
            },
          },
        });
      }

      const ex1Id = shortId(3);
      const ex2Id = shortId(3);
      txItems.push(
        {
          Put: {
            TableName: tableName(),
            Item: {
              PK: `GROUP#${groupId}`,
              SK: `EXCL#${ex1Id}`,
              exclId: ex1Id,
              userA: "demo-aarav",
              userB: "demo-diya",
              bidirectional: true,
              createdAt: now,
            },
          },
        },
        {
          Put: {
            TableName: tableName(),
            Item: {
              PK: `GROUP#${groupId}`,
              SK: `EXCL#${ex2Id}`,
              exclId: ex2Id,
              userA: "demo-kabir",
              userB: "demo-meera",
              bidirectional: true,
              createdAt: now,
            },
          },
        },
        {
          Put: {
            TableName: tableName(),
            Item: auditRecord(
              groupId,
              "demo_seeded",
              null,
              6,
              "Seeded 6-city demo group with 2 bidirectional exclusions."
            ),
          },
        }
      );

      await transactWrite(txItems);
      return json(event, 201, {
        groupId,
        name: groupName,
        inviteCode,
        budget,
        shipByDate,
        organizerId,
        participantCount: DEMO_PERSONAS.length,
        exclusionCount: 2,
      });
    }

    // All remaining routes require authentication.
    const caller = await authenticate(event);

    // GET /groups - list caller's groups
    if (method === "GET" && path === "/groups") {
      const links = await queryByPrefix(`USER#${caller.userId}`, "GROUP#");
      return json(event, 200, { groups: links });
    }

    // 1. POST /groups - create group
    if (method === "POST" && path === "/groups") {
      const body = parseBody(event);
      if (!body) return json(event, 400, { error: "Invalid JSON body." });

      const name = String(body.name || "").trim();
      const budget = Number(body.budget);
      const shipByDate = String(body.shipByDate || "").trim();
      const inviteCode = sanitizeInviteCode(body.inviteCode);
      const city = String(body.city || "").trim();
      const shippingNote = String(body.shippingNote || "").trim();

      if (!name || name.length > 80) {
        return json(event, 400, { error: "Group name is required (1-80 chars)." });
      }
      if (!Number.isFinite(budget) || budget <= 0) {
        return json(event, 400, { error: "Budget must be a positive number." });
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(shipByDate)) {
        return json(event, 400, { error: "shipByDate must be formatted YYYY-MM-DD." });
      }

      const groupId = shortId(6);
      const now = new Date().toISOString();

      const txItems = [
        {
          Put: {
            TableName: tableName(),
            Item: {
              PK: `GROUP#${groupId}`,
              SK: "META",
              groupId,
              name,
              budget,
              shipByDate,
              inviteCode,
              organizerId: caller.userId,
              status: "OPEN",
              isDemo: caller.isDemo,
              createdAt: now,
            },
          },
        },
        {
          Put: {
            TableName: tableName(),
            Item: {
              PK: `INVITE#${inviteCode}`,
              SK: `GROUP#${groupId}`,
              groupId,
              name,
            },
          },
        },
        {
          Put: {
            TableName: tableName(),
            Item: {
              PK: `GROUP#${groupId}`,
              SK: `MEMBER#${caller.userId}`,
              userId: caller.userId,
              name: caller.name,
              email: caller.email,
              city,
              shippingNote,
              wishlist: [],
              active: true,
              droppedAt: null,
              isDemo: caller.isDemo,
              joinedAt: now,
            },
          },
        },
        {
          Put: {
            TableName: tableName(),
            Item: {
              PK: `USER#${caller.userId}`,
              SK: `GROUP#${groupId}`,
              groupId,
              name,
              inviteCode,
              budget,
              shipByDate,
              role: "organizer",
              isDemo: caller.isDemo,
              joinedAt: now,
            },
          },
        },
        {
          Put: {
            TableName: tableName(),
            Item: auditRecord(groupId, "group_created", null, 1, "Group created."),
          },
        },
      ];

      await transactWrite(txItems);
      return json(event, 201, {
        groupId,
        name,
        budget,
        shipByDate,
        inviteCode,
        organizerId: caller.userId,
        status: "OPEN",
      });
    }

    // Group-scoped routes: /groups/:id/...
    const groupMatch = path.match(/^\/groups\/([A-Za-z0-9_-]+)(?:\/([A-Za-z0-9_-]+))?$/);
    if (!groupMatch) {
      return json(event, 404, { error: "Route not found." });
    }
    const groupId = groupMatch[1];
    const action = groupMatch[2] || "";

    const meta = await getItem(`GROUP#${groupId}`, "META");
    if (!meta) {
      return json(event, 404, { error: "Group not found." });
    }

    // GET /groups/:id - privacy-safe group view (never returns assignments)
    if (method === "GET" && !action) {
      const member = await getItem(`GROUP#${groupId}`, `MEMBER#${caller.userId}`);
      if (!member) {
        return json(event, 403, { error: "You are not a member of this group." });
      }
      const isOrganizer = meta.organizerId === caller.userId;
      const members = await queryByPrefix(`GROUP#${groupId}`, "MEMBER#");
      const safeMembers = members.map((m) => ({
        userId: m.userId,
        name: m.name,
        city: m.city,
        active: m.active,
        isOrganizer: m.userId === meta.organizerId,
      }));

      const myAssignment =
        meta.status === "DRAWN"
          ? await getItem(`GROUP#${groupId}`, `ASSIGN#${caller.userId}`)
          : null;

      let exclusions = [];
      let auditLog = [];
      if (isOrganizer) {
        exclusions = await queryByPrefix(`GROUP#${groupId}`, "EXCL#");
        auditLog = await queryByPrefix(`GROUP#${groupId}`, "AUDIT#", false);
      }

      return json(event, 200, {
        group: {
          groupId: meta.groupId,
          name: meta.name,
          budget: meta.budget,
          shipByDate: meta.shipByDate,
          inviteCode: meta.inviteCode,
          organizerId: meta.organizerId,
          status: meta.status,
          isDemo: Boolean(meta.isDemo),
        },
        isOrganizer,
        me: {
          userId: member.userId,
          name: member.name,
          city: member.city,
          shippingNote: member.shippingNote,
          wishlist: member.wishlist || [],
          active: member.active,
          giftBought: Boolean(myAssignment?.giftBought),
        },
        members: safeMembers,
        exclusions: exclusions.map((e) => ({
          exclId: e.exclId,
          userA: e.userA,
          userB: e.userB,
          bidirectional: Boolean(e.bidirectional),
        })),
        auditLog: auditLog.map((a) => ({
          event: a.event,
          strategyUsed: a.strategyUsed,
          affectedCount: a.affectedCount,
          note: a.note,
          timestamp: a.timestamp,
        })),
      });
    }

    // 2. POST /groups/:id/join (and PUT /groups/:id/wishlist)
    if (
      (method === "POST" && action === "join") ||
      (method === "PUT" && action === "wishlist")
    ) {
      const body = parseBody(event);
      if (!body) return json(event, 400, { error: "Invalid JSON body." });

      const city = String(body.city || "").trim();
      const shippingNote = String(body.shippingNote || "").trim();
      if (!city || city.length > 80) {
        return json(event, 400, { error: "City is required (1-80 chars)." });
      }
      if (shippingNote.length > 300) {
        return json(event, 400, { error: "Shipping note must be 300 chars or fewer." });
      }

      const wlCheck = validateWishlist(body.wishlist, meta.budget);
      if (!wlCheck.ok) {
        return json(event, 400, { error: wlCheck.message });
      }

      const existing = await getItem(`GROUP#${groupId}`, `MEMBER#${caller.userId}`);
      if (action === "join" && !existing && meta.status === "DRAWN") {
        return json(event, 400, { error: "Cannot join after the draw has already run." });
      }
      if (action === "join" && !existing && body.inviteCode) {
        if (sanitizeInviteCode(body.inviteCode) !== meta.inviteCode) {
          return json(event, 403, { error: "Invalid invite code." });
        }
      }

      const now = new Date().toISOString();
      const memberItem = {
        PK: `GROUP#${groupId}`,
        SK: `MEMBER#${caller.userId}`,
        userId: caller.userId,
        name: existing?.name || String(body.name || caller.name).trim() || caller.name,
        email: existing?.email || caller.email,
        city,
        shippingNote,
        wishlist: wlCheck.items,
        active: existing ? existing.active : true,
        droppedAt: existing ? existing.droppedAt : null,
        isDemo: caller.isDemo,
        joinedAt: existing?.joinedAt || now,
        updatedAt: now,
      };

      const txItems = [
        { Put: { TableName: tableName(), Item: memberItem } },
        {
          Put: {
            TableName: tableName(),
            Item: {
              PK: `USER#${caller.userId}`,
              SK: `GROUP#${groupId}`,
              groupId,
              name: meta.name,
              inviteCode: meta.inviteCode,
              budget: meta.budget,
              shipByDate: meta.shipByDate,
              role: meta.organizerId === caller.userId ? "organizer" : "member",
              isDemo: caller.isDemo,
              joinedAt: existing?.joinedAt || now,
            },
          },
        },
      ];

      await transactWrite(txItems);
      return json(event, 200, {
        status: existing ? "updated" : "joined",
        userId: caller.userId,
        city,
        shippingNote,
        wishlist: wlCheck.items,
      });
    }

    // 3. POST /groups/:id/exclusions - organizer adds off-limits pair
    if (method === "POST" && action === "exclusions") {
      if (meta.organizerId !== caller.userId) {
        return json(event, 403, { error: "Only the group organizer can add exclusions." });
      }
      if (meta.status === "DRAWN") {
        return json(event, 400, { error: "Cannot add exclusions after the draw has completed." });
      }
      const body = parseBody(event);
      if (!body) return json(event, 400, { error: "Invalid JSON body." });

      const userA = String(body.userA || "").trim();
      const userB = String(body.userB || "").trim();
      const bidirectional = Boolean(body.bidirectional);

      if (!userA || !userB || userA === userB) {
        return json(event, 400, { error: "Provide two distinct participant IDs." });
      }

      const [mA, mB] = await Promise.all([
        getItem(`GROUP#${groupId}`, `MEMBER#${userA}`),
        getItem(`GROUP#${groupId}`, `MEMBER#${userB}`),
      ]);
      if (!mA || !mB) {
        return json(event, 400, { error: "Both users must belong to this group." });
      }

      const exclId = shortId(4);
      const item = {
        PK: `GROUP#${groupId}`,
        SK: `EXCL#${exclId}`,
        exclId,
        userA,
        userB,
        bidirectional,
        createdAt: new Date().toISOString(),
      };
      await putItem(item);
      return json(event, 201, { exclId, userA, userB, bidirectional });
    }

    // 4. POST /groups/:id/draw - organizer runs randomized Kuhn matching, saves atomically
    if (method === "POST" && action === "draw") {
      if (meta.organizerId !== caller.userId) {
        return json(event, 403, { error: "Only the group organizer can run the draw." });
      }
      if (meta.status === "DRAWN") {
        return json(event, 400, { error: "Draw has already been completed for this group." });
      }

      const members = await queryByPrefix(`GROUP#${groupId}`, "MEMBER#");
      const activeIds = members.filter((m) => m.active).map((m) => m.userId);
      const exclusions = await queryByPrefix(`GROUP#${groupId}`, "EXCL#");

      const result = computeDraw(activeIds, exclusions);
      if (!result.ok) {
        return json(event, 400, { error: result.reason });
      }

      if (activeIds.length + 2 > 100) {
        return json(event, 400, {
          error: "Group exceeds 98 participants (DynamoDB single-transaction limit).",
        });
      }

      const now = new Date().toISOString();
      const txItems = [];
      for (const [giverId, receiverId] of result.matching) {
        txItems.push({
          Put: {
            TableName: tableName(),
            Item: {
              PK: `GROUP#${groupId}`,
              SK: `ASSIGN#${giverId}`,
              giverId,
              receiverId,
              reassignedFlag: false,
              giftBought: false,
              boughtAt: null,
              updatedAt: now,
            },
          },
        });
      }

      txItems.push(
        {
          Update: {
            TableName: tableName(),
            Key: { PK: `GROUP#${groupId}`, SK: "META" },
            UpdateExpression: "SET #s = :drawn, drawnAt = :now",
            ConditionExpression: "#s <> :drawn",
            ExpressionAttributeNames: { "#s": "status" },
            ExpressionAttributeValues: { ":drawn": "DRAWN", ":now": now },
          },
        },
        {
          Put: {
            TableName: tableName(),
            Item: auditRecord(
              groupId,
              "draw_completed",
              "randomized-kuhn",
              activeIds.length,
              "Initial draw committed atomically."
            ),
          },
        }
      );

      await transactWrite(txItems);
      // Never return assignments in the response.
      return json(event, 200, {
        status: "drawn",
        participantCount: activeIds.length,
        drawnAt: now,
      });
    }

    // 5. GET /groups/:id/my-match - caller sees ONLY their own receiver
    if (method === "GET" && action === "my-match") {
      if (meta.status !== "DRAWN") {
        return json(event, 400, { error: "Draw has not run yet." });
      }
      const member = await getItem(`GROUP#${groupId}`, `MEMBER#${caller.userId}`);
      if (!member) {
        return json(event, 403, { error: "You are not a member of this group." });
      }
      if (!member.active) {
        return json(event, 200, { droppedOut: true, match: null });
      }
      const assignment = await getItem(`GROUP#${groupId}`, `ASSIGN#${caller.userId}`);
      if (!assignment) {
        return json(event, 404, { error: "No assignment found for your account." });
      }
      const receiver = await getItem(`GROUP#${groupId}`, `MEMBER#${assignment.receiverId}`);
      if (!receiver) {
        return json(event, 500, { error: "Assigned recipient profile is missing." });
      }

      return json(event, 200, {
        droppedOut: false,
        match: {
          name: receiver.name,
          city: receiver.city,
          shippingNote: receiver.shippingNote,
          wishlist: receiver.wishlist || [],
          reassignedFlag: Boolean(assignment.reassignedFlag),
          giftBought: Boolean(assignment.giftBought),
          updatedAt: assignment.updatedAt,
        },
      });
    }

    // 6. POST /groups/:id/gift-bought - lock caller's own assignment
    if (method === "POST" && action === "gift-bought") {
      if (meta.status !== "DRAWN") {
        return json(event, 400, { error: "Draw has not run yet." });
      }
      const now = new Date().toISOString();
      try {
        await updateItem({
          Key: { PK: `GROUP#${groupId}`, SK: `ASSIGN#${caller.userId}` },
          UpdateExpression: "SET giftBought = :t, boughtAt = :now, updatedAt = :now",
          ConditionExpression: "attribute_exists(PK) AND giftBought <> :t",
          ExpressionAttributeValues: { ":t": true, ":now": now },
        });
      } catch (err) {
        if (err.name === "ConditionalCheckFailedException") {
          return json(event, 409, {
            error: "Assignment does not exist or gift is already locked as bought.",
          });
        }
        throw err;
      }

      await putItem(
        auditRecord(groupId, "gift_bought", null, 1, "A giver locked their gift as bought.")
      );
      return json(event, 200, { status: "locked", giftBought: true, boughtAt: now });
    }

    // 7. POST /groups/:id/dropout - 3-tier blind recovery without leaking assignments
    if (method === "POST" && action === "dropout") {
      const body = parseBody(event);
      if (!body) return json(event, 400, { error: "Invalid JSON body." });
      const targetUserId = String(body.userId || "").trim();
      if (!targetUserId) {
        return json(event, 400, { error: "userId is required." });
      }
      if (meta.organizerId !== caller.userId && caller.userId !== targetUserId) {
        return json(event, 403, { error: "Only the organizer or the participant can trigger dropout." });
      }

      const targetMember = await getItem(`GROUP#${groupId}`, `MEMBER#${targetUserId}`);
      if (!targetMember) {
        return json(event, 404, { error: "Participant not found in group." });
      }
      if (!targetMember.active) {
        return json(event, 400, { error: "Participant has already dropped out." });
      }

      const now = new Date().toISOString();

      if (meta.status !== "DRAWN") {
        await transactWrite([
          {
            Update: {
              TableName: tableName(),
              Key: { PK: `GROUP#${groupId}`, SK: `MEMBER#${targetUserId}` },
              UpdateExpression: "SET active = :f, droppedAt = :now",
              ExpressionAttributeValues: { ":f": false, ":now": now },
            },
          },
          {
            Put: {
              TableName: tableName(),
              Item: auditRecord(
                groupId,
                "dropout_pre_draw",
                "pre-draw-removal",
                0,
                "Participant removed before draw."
              ),
            },
          },
        ]);
        return json(event, 200, {
          status: "repaired",
          affectedCount: 0,
          strategyUsed: "pre-draw-removal",
        });
      }

      const [members, exclusions, assignments] = await Promise.all([
        queryByPrefix(`GROUP#${groupId}`, "MEMBER#"),
        queryByPrefix(`GROUP#${groupId}`, "EXCL#"),
        queryByPrefix(`GROUP#${groupId}`, "ASSIGN#"),
      ]);
      const activeIds = members.filter((m) => m.active).map((m) => m.userId);

      const recovery = computeDropoutRecovery({
        dropoutId: targetUserId,
        activeMemberIds: activeIds,
        exclusions,
        assignments,
      });
      if (!recovery.ok) {
        return json(event, 400, { error: recovery.reason });
      }

      const txItems = [
        {
          Update: {
            TableName: tableName(),
            Key: { PK: `GROUP#${groupId}`, SK: `MEMBER#${targetUserId}` },
            UpdateExpression: "SET active = :f, droppedAt = :now",
            ConditionExpression: "active = :t",
            ExpressionAttributeValues: { ":f": false, ":t": true, ":now": now },
          },
        },
        {
          Delete: {
            TableName: tableName(),
            Key: { PK: `GROUP#${groupId}`, SK: `ASSIGN#${recovery.removedGiverId}` },
          },
        },
      ];

      for (const upd of recovery.updatedAssignments) {
        txItems.push({
          Update: {
            TableName: tableName(),
            Key: { PK: `GROUP#${groupId}`, SK: `ASSIGN#${upd.giverId}` },
            UpdateExpression:
              "SET receiverId = :r, reassignedFlag = :rf, updatedAt = :now",
            ConditionExpression: "giftBought <> :t",
            ExpressionAttributeValues: {
              ":r": upd.receiverId,
              ":rf": true,
              ":t": true,
              ":now": now,
            },
          },
        });
      }

      txItems.push({
        Put: {
          TableName: tableName(),
          Item: auditRecord(
            groupId,
            "dropout_repaired",
            recovery.strategyUsed,
            recovery.affectedCount,
            `Dropout repaired via ${recovery.strategyUsed} (${recovery.affectedCount} giver(s) reassigned).`
          ),
        },
      });

      await transactWrite(txItems);
      return json(event, 200, {
        status: "repaired",
        affectedCount: recovery.affectedCount,
        strategyUsed: recovery.strategyUsed,
      });
    }

    return json(event, 404, { error: "Route not found." });
  } catch (err) {
    if (err && typeof err.statusCode === "number") {
      return json(event, err.statusCode, { error: err.message });
    }
    console.error("Unhandled error:", err);
    return json(event, 500, { error: "Internal server error." });
  }
}
