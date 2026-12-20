import React, { useCallback, useEffect, useMemo, useState } from "react";
import { API_CONFIGURED, DEMO_MODE_ENABLED, DEMO_PERSONAS, apiRequest } from "./api.js";
import {
  confirmSignUp,
  isCognitoConfigured,
  loadSession,
  signIn,
  signOut,
  signUp,
} from "./auth.js";

const SNOW_PARTICLES = Array.from({ length: 24 }, (_, i) => ({
  left: `${(i * 4.3 + 2) % 100}%`,
  duration: `${14 + (i % 7) * 3}s`,
  delay: `-${(i * 2.1) % 18}s`,
}));

function SnowField() {
  return (
    <div className="snow-layer" aria-hidden="true">
      {SNOW_PARTICLES.map((p, idx) => (
        <span
          key={idx}
          className="snow-dot"
          style={{
            left: p.left,
            animationDuration: p.duration,
            animationDelay: p.delay,
          }}
        />
      ))}
    </div>
  );
}

function StatusBadge({ children, tone = "neutral" }) {
  const styles = {
    neutral: "border-zinc-700 text-zinc-300",
    ok: "border-green-700 text-green-400",
    warn: "border-red-700 text-red-400",
  };
  return (
    <span className={`inline-block border px-2 py-0.5 font-mono text-[11px] uppercase tracking-wider ${styles[tone]}`}>
      {children}
    </span>
  );
}

export default function App() {
  const [session, setSession] = useState(() => loadSession());
  const [demoUserId, setDemoUserId] = useState(
    DEMO_MODE_ENABLED ? DEMO_PERSONAS[0].userId : ""
  );
  const [authModal, setAuthModal] = useState(false);
  const [authStep, setAuthStep] = useState("signin"); // signin | signup | confirm
  const [authForm, setAuthForm] = useState({ name: "", email: "", password: "", code: "" });
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState("");

  const [groups, setGroups] = useState([]);
  const [activeGroupId, setActiveGroupId] = useState("");
  const [groupData, setGroupData] = useState(null);
  const [myMatch, setMyMatch] = useState(null);
  const [matchRevealed, setMatchRevealed] = useState(false);
  const [tab, setTab] = useState("wishlist"); // wishlist | match | organizer

  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState({
    name: "",
    budget: "1500",
    shipByDate: "2026-12-23",
    inviteCode: "",
    city: "",
    shippingNote: "",
  });

  const [joinOpen, setJoinOpen] = useState(false);
  const [joinForm, setJoinForm] = useState({
    groupId: "",
    inviteCode: "",
    city: "",
    shippingNote: "",
  });

  const [wlCity, setWlCity] = useState("");
  const [wlNote, setWlNote] = useState("");
  const [wlItems, setWlItems] = useState([]);

  const [exclA, setExclA] = useState("");
  const [exclB, setExclB] = useState("");
  const [exclBi, setExclBi] = useState(true);

  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null); // { tone: "ok" | "warn", text: string }

  const activeAuth = useMemo(() => {
    if (session?.idToken) {
      return { mode: "cognito", idToken: session.idToken, demoUserId: "" };
    }
    if (DEMO_MODE_ENABLED && demoUserId) {
      return { mode: "demo", idToken: "", demoUserId };
    }
    return { mode: "none", idToken: "", demoUserId: "" };
  }, [session, demoUserId]);

  const callApi = useCallback(
    (path, opts = {}) =>
      apiRequest(path, {
        ...opts,
        idToken: activeAuth.idToken,
        demoUserId: activeAuth.demoUserId,
      }),
    [activeAuth]
  );

  const refreshGroups = useCallback(async () => {
    if (!API_CONFIGURED || activeAuth.mode === "none") {
      setGroups([]);
      return;
    }
    try {
      const res = await callApi("/groups");
      const list = res.groups || [];
      setGroups(list);
      setActiveGroupId((prev) =>
        prev && list.some((g) => g.groupId === prev) ? prev : list[0]?.groupId || ""
      );
    } catch (err) {
      setNotice({ tone: "warn", text: err.message });
    }
  }, [activeAuth.mode, callApi]);

  const refreshActiveGroup = useCallback(
    async (gid = activeGroupId) => {
      if (!API_CONFIGURED || !gid || activeAuth.mode === "none") {
        setGroupData(null);
        setMyMatch(null);
        return;
      }
      try {
        const data = await callApi(`/groups/${gid}`);
        setGroupData(data);
        setWlCity(data.me?.city || "");
        setWlNote(data.me?.shippingNote || "");
        setWlItems(data.me?.wishlist || []);

        if (data.members?.length >= 2) {
          setExclA((prev) => prev || data.members[0].userId);
          setExclB((prev) => prev || data.members[1].userId);
        }

        if (data.group?.status === "DRAWN") {
          try {
            const matchRes = await callApi(`/groups/${gid}/my-match`);
            setMyMatch(matchRes);
          } catch {
            setMyMatch(null);
          }
        } else {
          setMyMatch(null);
        }
      } catch (err) {
        setGroupData(null);
        setMyMatch(null);
        setNotice({ tone: "warn", text: err.message });
      }
    },
    [activeAuth.mode, activeGroupId, callApi]
  );

  useEffect(() => {
    setMatchRevealed(false);
    refreshGroups();
  }, [refreshGroups]);

  useEffect(() => {
    setMatchRevealed(false);
    refreshActiveGroup(activeGroupId);
  }, [activeGroupId, activeAuth.demoUserId, activeAuth.idToken, refreshActiveGroup]);

  async function handleAuthSubmit(e) {
    e.preventDefault();
    setAuthBusy(true);
    setAuthError("");
    try {
      if (authStep === "signup") {
        await signUp({
          name: authForm.name.trim(),
          email: authForm.email.trim(),
          password: authForm.password,
        });
        setAuthStep("confirm");
      } else if (authStep === "confirm") {
        await confirmSignUp({
          email: authForm.email.trim(),
          code: authForm.code.trim(),
        });
        setAuthStep("signin");
        setAuthError("");
        setNotice({ tone: "ok", text: "Account confirmed. Sign in with your password." });
      } else {
        const next = await signIn({
          email: authForm.email.trim(),
          password: authForm.password,
        });
        setSession(next);
        setAuthModal(false);
        setNotice({ tone: "ok", text: `Signed in as ${next.email}.` });
      }
    } catch (err) {
      setAuthError(err.message);
    } finally {
      setAuthBusy(false);
    }
  }

  function handleSignOut() {
    signOut();
    setSession(null);
    setGroupData(null);
    setMyMatch(null);
    setNotice({ tone: "ok", text: "Signed out of Cognito." });
  }

  async function handleSeedDemo() {
    setBusy(true);
    setNotice(null);
    try {
      const res = await callApi("/demo/seed", { method: "POST" });
      setNotice({
        tone: "ok",
        text: `Seeded "${res.name}" (${res.participantCount} cities, ${res.exclusionCount} exclusions, code ${res.inviteCode}).`,
      });
      await refreshGroups();
      setActiveGroupId(res.groupId);
      setTab("organizer");
    } catch (err) {
      setNotice({ tone: "warn", text: err.message });
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateGroup(e) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      const res = await callApi("/groups", {
        method: "POST",
        body: {
          name: createForm.name.trim(),
          budget: Number(createForm.budget),
          shipByDate: createForm.shipByDate,
          inviteCode: createForm.inviteCode.trim() || undefined,
          city: createForm.city.trim(),
          shippingNote: createForm.shippingNote.trim(),
        },
      });
      setCreateOpen(false);
      setCreateForm({
        name: "",
        budget: "1500",
        shipByDate: "2026-12-23",
        inviteCode: "",
        city: "",
        shippingNote: "",
      });
      await refreshGroups();
      setActiveGroupId(res.groupId);
      setNotice({ tone: "ok", text: `Created "${res.name}" (invite ${res.inviteCode}).` });
    } catch (err) {
      setNotice({ tone: "warn", text: err.message });
    } finally {
      setBusy(false);
    }
  }

  async function handleJoinGroup(e) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      const gid = joinForm.groupId.trim();
      await callApi(`/groups/${gid}/join`, {
        method: "POST",
        body: {
          inviteCode: joinForm.inviteCode.trim() || undefined,
          city: joinForm.city.trim(),
          shippingNote: joinForm.shippingNote.trim(),
          wishlist: [],
        },
      });
      setJoinOpen(false);
      await refreshGroups();
      setActiveGroupId(gid);
      setNotice({ tone: "ok", text: `Joined group ${gid}.` });
    } catch (err) {
      setNotice({ tone: "warn", text: err.message });
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveWishlist(e) {
    e.preventDefault();
    if (!groupData) return;
    const budget = groupData.group.budget;
    for (const item of wlItems) {
      if (Number(item.price) > budget) {
        setNotice({
          tone: "warn",
          text: `"${item.title || "Item"}" exceeds budget (${budget}).`,
        });
        return;
      }
    }
    setBusy(true);
    setNotice(null);
    try {
      await callApi(`/groups/${groupData.group.groupId}/wishlist`, {
        method: "PUT",
        body: {
          city: wlCity.trim(),
          shippingNote: wlNote.trim(),
          wishlist: wlItems.map((it) => ({
            title: it.title.trim(),
            price: Number(it.price),
            url: it.url.trim(),
          })),
        },
      });
      setNotice({ tone: "ok", text: "Wishlist and city saved." });
      await refreshActiveGroup(groupData.group.groupId);
    } catch (err) {
      setNotice({ tone: "warn", text: err.message });
    } finally {
      setBusy(false);
    }
  }

  async function handleMarkGiftBought() {
    if (!groupData) return;
    setBusy(true);
    setNotice(null);
    try {
      await callApi(`/groups/${groupData.group.groupId}/gift-bought`, { method: "POST" });
      setNotice({ tone: "ok", text: "Gift locked as bought. Dropout recovery will protect this assignment." });
      await refreshActiveGroup(groupData.group.groupId);
    } catch (err) {
      setNotice({ tone: "warn", text: err.message });
    } finally {
      setBusy(false);
    }
  }

  async function handleAddExclusion(e) {
    e.preventDefault();
    if (!groupData) return;
    setBusy(true);
    setNotice(null);
    try {
      await callApi(`/groups/${groupData.group.groupId}/exclusions`, {
        method: "POST",
        body: { userA: exclA, userB: exclB, bidirectional: exclBi },
      });
      setNotice({ tone: "ok", text: "Exclusion added." });
      await refreshActiveGroup(groupData.group.groupId);
    } catch (err) {
      setNotice({ tone: "warn", text: err.message });
    } finally {
      setBusy(false);
    }
  }

  async function handleRunDraw() {
    if (!groupData) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await callApi(`/groups/${groupData.group.groupId}/draw`, { method: "POST" });
      setNotice({
        tone: "ok",
        text: `Draw committed atomically for ${res.participantCount} participants. No assignments returned to organizer.`,
      });
      await refreshActiveGroup(groupData.group.groupId);
    } catch (err) {
      setNotice({ tone: "warn", text: err.message });
    } finally {
      setBusy(false);
    }
  }

  async function handleDropout(userId, name) {
    if (!groupData) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await callApi(`/groups/${groupData.group.groupId}/dropout`, {
        method: "POST",
        body: { userId },
      });
      setNotice({
        tone: "ok",
        text: `Dropout for ${name} handled via ${res.strategyUsed} (${res.affectedCount} giver(s) affected).`,
      });
      await refreshActiveGroup(groupData.group.groupId);
    } catch (err) {
      setNotice({ tone: "warn", text: err.message });
    } finally {
      setBusy(false);
    }
  }

  const memberName = (id) =>
    groupData?.members?.find((m) => m.userId === id)?.name || id;

  const overBudgetCount = groupData
    ? wlItems.filter((it) => Number(it.price) > groupData.group.budget).length
    : 0;

  return (
    <div className="min-h-screen bg-black text-white relative">
      <SnowField />

      <div className="relative z-10">
        {/* Top bar */}
        <header className="border-b border-zinc-800 bg-black">
          <div className="mx-auto max-w-5xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="font-mono text-sm tracking-tight font-semibold">
                SECRET SANTA, SORTED
              </span>
              <StatusBadge tone={API_CONFIGURED ? "ok" : "warn"}>
                {API_CONFIGURED ? "LIVE AWS API" : "API URL MISSING"}
              </StatusBadge>
              {DEMO_MODE_ENABLED && !session && (
                <StatusBadge tone="neutral">DEMO MODE</StatusBadge>
              )}
            </div>

            <div className="flex items-center gap-2">
              {session ? (
                <>
                  <span className="font-mono text-xs text-zinc-400">{session.email}</span>
                  <button
                    onClick={handleSignOut}
                    className="border border-zinc-700 px-3 py-1 text-xs font-mono hover:border-white"
                  >
                    Sign out
                  </button>
                </>
              ) : (
                <button
                  onClick={() => {
                    setAuthError("");
                    setAuthModal(true);
                  }}
                  className="border border-zinc-700 px-3 py-1 text-xs font-mono hover:border-white"
                >
                  Cognito Login / Signup
                </button>
              )}
            </div>
          </div>

          {/* Judge Demo Switcher bar */}
          {DEMO_MODE_ENABLED && !session && (
            <div className="border-t border-zinc-900 bg-zinc-950">
              <div className="mx-auto max-w-5xl px-4 py-2 flex flex-wrap items-center gap-2">
                <span className="font-mono text-[11px] uppercase tracking-wider text-zinc-400 mr-1">
                  Judge Demo Switcher:
                </span>
                {DEMO_PERSONAS.map((p) => {
                  const active = demoUserId === p.userId;
                  return (
                    <button
                      key={p.userId}
                      onClick={() => setDemoUserId(p.userId)}
                      className={`border px-2.5 py-1 font-mono text-[11px] transition-colors ${
                        active
                          ? "border-white bg-white text-black font-semibold"
                          : "border-zinc-800 text-zinc-300 hover:border-zinc-500"
                      }`}
                    >
                      {p.name.split(" ")[0]} ({p.city})
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </header>

        <main className="mx-auto max-w-5xl px-4 py-6 space-y-6">
          {!API_CONFIGURED && (
            <div className="border border-red-800 bg-zinc-950 p-4 text-sm font-mono text-red-300">
              [FAIL] VITE_API_URL is not set. Deploy backend/ to AWS Lambda (Function URL) and set VITE_API_URL in .env or Amplify Hosting environment variables.
            </div>
          )}

          {notice && (
            <div
              className={`border px-4 py-2.5 text-sm font-mono flex items-center justify-between gap-4 ${
                notice.tone === "ok"
                  ? "border-green-800 text-green-300 bg-zinc-950"
                  : "border-red-800 text-red-300 bg-zinc-950"
              }`}
            >
              <span>
                [{notice.tone === "ok" ? "OK" : "FAIL"}] {notice.text}
              </span>
              <button
                onClick={() => setNotice(null)}
                className="text-xs text-zinc-400 hover:text-white"
              >
                dismiss
              </button>
            </div>
          )}

          {/* Group toolbar */}
          <section className="flex flex-wrap items-center justify-between gap-3 border border-zinc-800 bg-zinc-950 p-4">
            <div className="flex flex-wrap items-center gap-3">
              <label className="font-mono text-xs text-zinc-400 uppercase" htmlFor="group-select">
                Group
              </label>
              <select
                id="group-select"
                value={activeGroupId}
                onChange={(e) => setActiveGroupId(e.target.value)}
                className="border border-zinc-700 bg-black px-3 py-1.5 font-mono text-xs text-white min-w-[220px]"
              >
                {groups.length === 0 ? (
                  <option value="">No groups yet</option>
                ) : (
                  groups.map((g) => (
                    <option key={g.groupId} value={g.groupId}>
                      {g.name} [{g.inviteCode}]
                    </option>
                  ))
                )}
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={() => setCreateOpen((v) => !v)}
                className="border border-zinc-700 px-3 py-1.5 font-mono text-xs hover:border-white"
              >
                + New Group
              </button>
              <button
                onClick={() => setJoinOpen((v) => !v)}
                className="border border-zinc-700 px-3 py-1.5 font-mono text-xs hover:border-white"
              >
                Join Group
              </button>
              {DEMO_MODE_ENABLED && !session && (
                <button
                  disabled={busy}
                  onClick={handleSeedDemo}
                  className="border border-red-700 bg-red-950 px-3 py-1.5 font-mono text-xs text-red-200 hover:bg-red-900 disabled:opacity-50"
                >
                  Seed 6-City Demo
                </button>
              )}
            </div>
          </section>

          {/* Create group form */}
          {createOpen && (
            <form
              onSubmit={handleCreateGroup}
              className="border border-zinc-800 bg-zinc-950 p-4 grid grid-cols-1 sm:grid-cols-3 gap-3"
            >
              <input
                required
                placeholder="Group name"
                value={createForm.name}
                onChange={(e) => setCreateForm({ ...createForm, name: e.target.value })}
                className="border border-zinc-700 bg-black px-3 py-2 text-sm"
              />
              <input
                required
                type="number"
                min="1"
                placeholder="Budget (INR)"
                value={createForm.budget}
                onChange={(e) => setCreateForm({ ...createForm, budget: e.target.value })}
                className="border border-zinc-700 bg-black px-3 py-2 text-sm font-mono"
              />
              <input
                required
                type="date"
                value={createForm.shipByDate}
                onChange={(e) => setCreateForm({ ...createForm, shipByDate: e.target.value })}
                className="border border-zinc-700 bg-black px-3 py-2 text-sm font-mono"
              />
              <input
                placeholder="Invite code (optional)"
                value={createForm.inviteCode}
                onChange={(e) => setCreateForm({ ...createForm, inviteCode: e.target.value })}
                className="border border-zinc-700 bg-black px-3 py-2 text-sm font-mono"
              />
              <input
                placeholder="Your city"
                value={createForm.city}
                onChange={(e) => setCreateForm({ ...createForm, city: e.target.value })}
                className="border border-zinc-700 bg-black px-3 py-2 text-sm"
              />
              <div className="flex gap-2">
                <button
                  disabled={busy}
                  type="submit"
                  className="border border-white bg-white text-black px-4 py-2 text-xs font-mono font-semibold flex-1"
                >
                  Create
                </button>
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="border border-zinc-700 px-3 py-2 text-xs font-mono"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {/* Join group form */}
          {joinOpen && (
            <form
              onSubmit={handleJoinGroup}
              className="border border-zinc-800 bg-zinc-950 p-4 grid grid-cols-1 sm:grid-cols-2 gap-3"
            >
              <input
                required
                placeholder="Group ID"
                value={joinForm.groupId}
                onChange={(e) => setJoinForm({ ...joinForm, groupId: e.target.value })}
                className="border border-zinc-700 bg-black px-3 py-2 text-sm font-mono"
              />
              <input
                placeholder="Invite code (if required)"
                value={joinForm.inviteCode}
                onChange={(e) => setJoinForm({ ...joinForm, inviteCode: e.target.value })}
                className="border border-zinc-700 bg-black px-3 py-2 text-sm font-mono"
              />
              <input
                required
                placeholder="Your city"
                value={joinForm.city}
                onChange={(e) => setJoinForm({ ...joinForm, city: e.target.value })}
                className="border border-zinc-700 bg-black px-3 py-2 text-sm"
              />
              <input
                placeholder="Shipping note"
                value={joinForm.shippingNote}
                onChange={(e) => setJoinForm({ ...joinForm, shippingNote: e.target.value })}
                className="border border-zinc-700 bg-black px-3 py-2 text-sm"
              />
              <div className="flex gap-2 sm:col-span-2">
                <button
                  disabled={busy}
                  type="submit"
                  className="border border-white bg-white text-black px-4 py-2 text-xs font-mono font-semibold"
                >
                  Join
                </button>
                <button
                  type="button"
                  onClick={() => setJoinOpen(false)}
                  className="border border-zinc-700 px-3 py-2 text-xs font-mono"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {/* Active group */}
          {groupData ? (
            <section className="space-y-4">
              <div className="border border-zinc-800 bg-zinc-950 p-4 flex flex-wrap items-baseline justify-between gap-3">
                <div>
                  <h1 className="text-xl font-semibold tracking-tight">{groupData.group.name}</h1>
                  <p className="font-mono text-xs text-zinc-400 mt-1">
                    ID: {groupData.group.groupId} | INVITE: {groupData.group.inviteCode} | BUDGET: INR {groupData.group.budget} | SHIP BY: {groupData.group.shipByDate}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <StatusBadge tone={groupData.group.status === "DRAWN" ? "ok" : "neutral"}>
                    {groupData.group.status}
                  </StatusBadge>
                  {groupData.isOrganizer && <StatusBadge tone="neutral">ORGANIZER</StatusBadge>}
                  {!groupData.me.active && <StatusBadge tone="warn">DROPPED OUT</StatusBadge>}
                </div>
              </div>

              {/* Tabs */}
              <div className="flex border-b border-zinc-800 gap-1">
                {[
                  ["wishlist", "My Wishlist & City"],
                  ["match", "My Secret Match"],
                  ["organizer", "Organizer Controls"],
                ].map(([key, label]) => (
                  <button
                    key={key}
                    onClick={() => setTab(key)}
                    className={`px-4 py-2.5 font-mono text-xs uppercase tracking-wider border-b-2 transition-colors ${
                      tab === key
                        ? "border-white text-white"
                        : "border-transparent text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {/* TAB 1: My Wishlist & City */}
              {tab === "wishlist" && (
                <form
                  onSubmit={handleSaveWishlist}
                  className="border border-zinc-800 bg-zinc-950 p-5 space-y-5"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block font-mono text-xs text-zinc-400 mb-1">
                        City
                      </label>
                      <input
                        required
                        value={wlCity}
                        onChange={(e) => setWlCity(e.target.value)}
                        className="w-full border border-zinc-700 bg-black px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block font-mono text-xs text-zinc-400 mb-1">
                        Shipping Note
                      </label>
                      <input
                        value={wlNote}
                        onChange={(e) => setWlNote(e.target.value)}
                        placeholder="Delivery instructions or drop-off note"
                        className="w-full border border-zinc-700 bg-black px-3 py-2 text-sm"
                      />
                    </div>
                  </div>

                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-xs uppercase text-zinc-400">
                        Wishlist Items (Cap: INR {groupData.group.budget} each)
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setWlItems([...wlItems, { title: "", price: "", url: "" }])
                        }
                        className="border border-zinc-700 px-2.5 py-1 font-mono text-xs hover:border-white"
                      >
                        + Add Item
                      </button>
                    </div>

                    {wlItems.length === 0 && (
                      <p className="text-sm text-zinc-500 border border-zinc-900 p-3">
                        No wishlist items yet. Add up to 20 ideas within the budget.
                      </p>
                    )}

                    {wlItems.map((item, idx) => {
                      const priceNum = Number(item.price);
                      const over = item.price !== "" && priceNum > groupData.group.budget;
                      return (
                        <div
                          key={idx}
                          className={`grid grid-cols-1 sm:grid-cols-12 gap-2 border p-3 ${
                            over ? "border-red-700" : "border-zinc-800"
                          }`}
                        >
                          <input
                            required
                            placeholder="Gift title"
                            value={item.title}
                            onChange={(e) => {
                              const next = [...wlItems];
                              next[idx] = { ...item, title: e.target.value };
                              setWlItems(next);
                            }}
                            className="sm:col-span-4 border border-zinc-700 bg-black px-2.5 py-1.5 text-sm"
                          />
                          <div className="sm:col-span-2">
                            <input
                              required
                              type="number"
                              min="0"
                              placeholder="Price"
                              value={item.price}
                              onChange={(e) => {
                                const next = [...wlItems];
                                next[idx] = { ...item, price: e.target.value };
                                setWlItems(next);
                              }}
                              className={`w-full border bg-black px-2.5 py-1.5 text-sm font-mono ${
                                over ? "border-red-600 text-red-400" : "border-zinc-700"
                              }`}
                            />
                            {over && (
                              <span className="block font-mono text-[10px] text-red-400 mt-0.5">
                                Over INR {groupData.group.budget}
                              </span>
                            )}
                          </div>
                          <input
                            placeholder="https://... (optional)"
                            value={item.url}
                            onChange={(e) => {
                              const next = [...wlItems];
                              next[idx] = { ...item, url: e.target.value };
                              setWlItems(next);
                            }}
                            className="sm:col-span-5 border border-zinc-700 bg-black px-2.5 py-1.5 text-sm font-mono"
                          />
                          <button
                            type="button"
                            onClick={() => setWlItems(wlItems.filter((_, i) => i !== idx))}
                            className="sm:col-span-1 border border-zinc-800 px-2 py-1.5 font-mono text-xs text-zinc-400 hover:border-red-700 hover:text-red-400"
                          >
                            rm
                          </button>
                        </div>
                      );
                    })}
                  </div>

                  <div className="flex items-center justify-between pt-2 border-t border-zinc-900">
                    <span className="font-mono text-xs text-zinc-400">
                      {overBudgetCount > 0
                        ? `${overBudgetCount} item(s) exceed budget`
                        : "All items within budget"}
                    </span>
                    <button
                      disabled={busy || overBudgetCount > 0}
                      type="submit"
                      className="border border-white bg-white text-black px-4 py-2 font-mono text-xs font-semibold disabled:opacity-40"
                    >
                      Save Wishlist & City
                    </button>
                  </div>
                </form>
              )}

              {/* TAB 2: My Secret Match */}
              {tab === "match" && (
                <div className="border border-zinc-800 bg-zinc-950 p-5 space-y-4">
                  {groupData.group.status !== "DRAWN" ? (
                    <p className="text-sm text-zinc-400 font-mono">
                      The draw has not been run yet. Ask the organizer ({memberName(groupData.group.organizerId)}) to run it from Organizer Controls.
                    </p>
                  ) : myMatch?.droppedOut ? (
                    <div className="border border-red-800 p-4 text-sm font-mono text-red-300">
                      Your profile is marked as dropped out of this exchange.
                    </div>
                  ) : !myMatch?.match ? (
                    <p className="text-sm text-zinc-400 font-mono">
                      No match available for your account.
                    </p>
                  ) : (
                    <>
                      {myMatch.match.reassignedFlag && (
                        <div className="border border-red-700 bg-red-950/40 p-3 text-sm font-mono text-red-200">
                          [ALERT] Your assignment was updated due to a late dropout. Review the new recipient and shipping city below before buying.
                        </div>
                      )}

                      {!matchRevealed ? (
                        <div className="border border-zinc-800 p-8 text-center space-y-3">
                          <p className="text-sm text-zinc-400">
                            Match is hidden for privacy while screen-sharing.
                          </p>
                          <button
                            onClick={() => setMatchRevealed(true)}
                            className="border border-white bg-white text-black px-5 py-2 font-mono text-xs font-semibold"
                          >
                            Reveal My Secret Match
                          </button>
                        </div>
                      ) : (
                        <div className="border border-zinc-700 p-5 space-y-4">
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div>
                              <p className="font-mono text-[11px] uppercase text-zinc-400">
                                You are gifting to
                              </p>
                              <h2 className="text-2xl font-semibold mt-1">
                                {myMatch.match.name}
                              </h2>
                              <p className="font-mono text-xs text-zinc-300 mt-1">
                                City: {myMatch.match.city}
                              </p>
                            </div>
                            <div className="flex items-center gap-2">
                              {myMatch.match.giftBought && (
                                <StatusBadge tone="ok">GIFT BOUGHT (LOCKED)</StatusBadge>
                              )}
                              <button
                                onClick={() => setMatchRevealed(false)}
                                className="border border-zinc-700 px-2.5 py-1 font-mono text-xs hover:border-white"
                              >
                                Hide
                              </button>
                            </div>
                          </div>

                          {myMatch.match.shippingNote && (
                            <div className="border-t border-zinc-800 pt-3">
                              <p className="font-mono text-[11px] uppercase text-zinc-400">
                                Shipping Note
                              </p>
                              <p className="text-sm text-zinc-200 mt-1">
                                {myMatch.match.shippingNote}
                              </p>
                            </div>
                          )}

                          <div className="border-t border-zinc-800 pt-3 space-y-2">
                            <p className="font-mono text-[11px] uppercase text-zinc-400">
                              Their Wishlist
                            </p>
                            {myMatch.match.wishlist.length === 0 ? (
                              <p className="text-sm text-zinc-500">No items added yet.</p>
                            ) : (
                              <ul className="space-y-2">
                                {myMatch.match.wishlist.map((it, i) => (
                                  <li
                                    key={i}
                                    className="border border-zinc-800 p-3 flex flex-wrap items-center justify-between gap-2"
                                  >
                                    <div>
                                      <p className="text-sm font-medium">{it.title}</p>
                                      {it.url && (
                                        <a
                                          href={it.url}
                                          target="_blank"
                                          rel="noreferrer"
                                          className="font-mono text-xs text-zinc-400 underline hover:text-white"
                                        >
                                          {it.url}
                                        </a>
                                      )}
                                    </div>
                                    <span className="font-mono text-xs text-zinc-300">
                                      INR {it.price}
                                    </span>
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>

                          <div className="border-t border-zinc-800 pt-4 flex flex-wrap items-center justify-between gap-3">
                            <p className="font-mono text-[11px] text-zinc-500">
                              Locking prevents dropout recovery from reassigning your match.
                            </p>
                            <button
                              disabled={busy || myMatch.match.giftBought}
                              onClick={handleMarkGiftBought}
                              className={`border px-4 py-2 font-mono text-xs font-semibold ${
                                myMatch.match.giftBought
                                  ? "border-green-800 text-green-400 cursor-not-allowed"
                                  : "border-green-600 bg-green-950 text-green-200 hover:bg-green-900"
                              }`}
                            >
                              {myMatch.match.giftBought
                                ? "Gift Bought (Locked)"
                                : "Mark Gift Bought"}
                            </button>
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}

              {/* TAB 3: Organizer Controls */}
              {tab === "organizer" && (
                <div className="space-y-4">
                  {!groupData.isOrganizer && (
                    <div className="border border-zinc-800 bg-zinc-950 p-4 text-sm font-mono text-zinc-400">
                      Viewing as participant. Switch to organizer ({memberName(groupData.group.organizerId)}) to add exclusions, run the draw, or trigger dropout recovery.
                    </div>
                  )}

                  {/* Members + Dropout */}
                  <div className="border border-zinc-800 bg-zinc-950 p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h2 className="font-mono text-xs uppercase tracking-wider text-zinc-300">
                        Participants ({groupData.members.filter((m) => m.active).length} active / {groupData.members.length} total)
                      </h2>
                      {groupData.isOrganizer && groupData.group.status !== "DRAWN" && (
                        <button
                          disabled={busy}
                          onClick={handleRunDraw}
                          className="border border-white bg-white text-black px-4 py-1.5 font-mono text-xs font-semibold disabled:opacity-50"
                        >
                          Run Draw (Atomic)
                        </button>
                      )}
                    </div>

                    <div className="divide-y divide-zinc-900 border border-zinc-800">
                      {groupData.members.map((m) => (
                        <div
                          key={m.userId}
                          className="px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 text-sm"
                        >
                          <div className="flex items-center gap-2">
                            <span className={m.active ? "text-white" : "text-zinc-500 line-through"}>
                              {m.name}
                            </span>
                            <span className="font-mono text-xs text-zinc-500">({m.city || "no city"})</span>
                            {m.isOrganizer && <StatusBadge>ORG</StatusBadge>}
                            {!m.active && <StatusBadge tone="warn">DROPPED</StatusBadge>}
                          </div>

                          {groupData.isOrganizer && m.active && (
                            <button
                              disabled={busy}
                              onClick={() => handleDropout(m.userId, m.name)}
                              className="border border-red-800 px-2.5 py-1 font-mono text-[11px] text-red-300 hover:bg-red-950 disabled:opacity-50"
                            >
                              Trigger Late Dropout
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Exclusions */}
                  {groupData.isOrganizer && (
                    <div className="border border-zinc-800 bg-zinc-950 p-4 space-y-3">
                      <h2 className="font-mono text-xs uppercase tracking-wider text-zinc-300">
                        Exclusions (Off-Limits Pairs)
                      </h2>

                      {groupData.group.status !== "DRAWN" && (
                        <form onSubmit={handleAddExclusion} className="flex flex-wrap items-center gap-2">
                          <select
                            value={exclA}
                            onChange={(e) => setExclA(e.target.value)}
                            className="border border-zinc-700 bg-black px-2.5 py-1.5 font-mono text-xs"
                          >
                            {groupData.members.map((m) => (
                              <option key={m.userId} value={m.userId}>
                                {m.name}
                              </option>
                            ))}
                          </select>
                          <span className="font-mono text-xs text-zinc-500">cannot match</span>
                          <select
                            value={exclB}
                            onChange={(e) => setExclB(e.target.value)}
                            className="border border-zinc-700 bg-black px-2.5 py-1.5 font-mono text-xs"
                          >
                            {groupData.members.map((m) => (
                              <option key={m.userId} value={m.userId}>
                                {m.name}
                              </option>
                            ))}
                          </select>
                          <label className="flex items-center gap-1.5 font-mono text-xs text-zinc-300">
                            <input
                              type="checkbox"
                              checked={exclBi}
                              onChange={(e) => setExclBi(e.target.checked)}
                            />
                            bidirectional
                          </label>
                          <button
                            disabled={busy}
                            type="submit"
                            className="border border-zinc-600 px-3 py-1.5 font-mono text-xs hover:border-white"
                          >
                            Add Pair
                          </button>
                        </form>
                      )}

                      {groupData.exclusions.length === 0 ? (
                        <p className="font-mono text-xs text-zinc-500">No exclusions configured.</p>
                      ) : (
                        <ul className="space-y-1 font-mono text-xs text-zinc-300">
                          {groupData.exclusions.map((ex) => (
                            <li key={ex.exclId} className="border border-zinc-800 px-3 py-1.5">
                              {memberName(ex.userA)} {ex.bidirectional ? "<->" : "->"} {memberName(ex.userB)}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}

                  {/* Privacy-safe Audit Log */}
                  {groupData.isOrganizer && (
                    <div className="border border-zinc-800 bg-zinc-950 p-4 space-y-3">
                      <div className="flex items-center justify-between">
                        <h2 className="font-mono text-xs uppercase tracking-wider text-zinc-300">
                          Privacy-Safe Audit Log
                        </h2>
                        <span className="font-mono text-[11px] text-zinc-500">
                          Never records who got whom
                        </span>
                      </div>

                      {groupData.auditLog.length === 0 ? (
                        <p className="font-mono text-xs text-zinc-500">No events logged yet.</p>
                      ) : (
                        <div className="border border-zinc-800 divide-y divide-zinc-900">
                          {groupData.auditLog.map((entry, i) => (
                            <div
                              key={i}
                              className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 font-mono text-xs"
                            >
                              <div className="space-y-0.5">
                                <span className="text-white">{entry.event}</span>
                                {entry.strategyUsed && (
                                  <span className="text-green-400 ml-2">
                                    [{entry.strategyUsed}]
                                  </span>
                                )}
                                <span className="text-zinc-400 ml-2">
                                  affected={entry.affectedCount}
                                </span>
                                <p className="text-zinc-500">{entry.note}</p>
                              </div>
                              <span className="text-zinc-600">
                                {entry.timestamp?.replace("T", " ").slice(0, 19)}Z
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </section>
          ) : (
            <section className="border border-zinc-800 bg-zinc-950 p-8 text-center space-y-3">
              <h1 className="text-lg font-semibold">No group selected</h1>
              <p className="text-sm text-zinc-400 max-w-md mx-auto">
                Create a new exchange, join with a group ID, or click Seed 6-City Demo to populate Delhi, Mumbai, Bengaluru, Pune, Chennai, and Kolkata instantly.
              </p>
            </section>
          )}
        </main>
      </div>

      {/* Cognito Auth Modal */}
      {authModal && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
          <div className="w-full max-w-sm border border-zinc-700 bg-zinc-950 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-mono text-xs uppercase tracking-wider">
                {authStep === "signin"
                  ? "Cognito Sign In"
                  : authStep === "signup"
                    ? "Cognito Sign Up"
                    : "Confirm Email Code"}
              </h2>
              <button
                onClick={() => setAuthModal(false)}
                className="font-mono text-xs text-zinc-400 hover:text-white"
              >
                close
              </button>
            </div>

            {!isCognitoConfigured() && (
              <p className="font-mono text-[11px] text-red-400 border border-red-800 p-2">
                Set VITE_COGNITO_REGION and VITE_COGNITO_CLIENT_ID to enable Cognito auth.
              </p>
            )}

            {authError && (
              <p className="font-mono text-xs text-red-400 border border-red-800 p-2">
                {authError}
              </p>
            )}

            <form onSubmit={handleAuthSubmit} className="space-y-3">
              {authStep === "signup" && (
                <input
                  required
                  placeholder="Display name"
                  value={authForm.name}
                  onChange={(e) => setAuthForm({ ...authForm, name: e.target.value })}
                  className="w-full border border-zinc-700 bg-black px-3 py-2 text-sm"
                />
              )}
              <input
                required
                type="email"
                placeholder="Email"
                value={authForm.email}
                onChange={(e) => setAuthForm({ ...authForm, email: e.target.value })}
                className="w-full border border-zinc-700 bg-black px-3 py-2 text-sm"
              />
              {authStep !== "confirm" ? (
                <input
                  required
                  type="password"
                  placeholder="Password"
                  value={authForm.password}
                  onChange={(e) => setAuthForm({ ...authForm, password: e.target.value })}
                  className="w-full border border-zinc-700 bg-black px-3 py-2 text-sm"
                />
              ) : (
                <input
                  required
                  placeholder="Verification code"
                  value={authForm.code}
                  onChange={(e) => setAuthForm({ ...authForm, code: e.target.value })}
                  className="w-full border border-zinc-700 bg-black px-3 py-2 text-sm font-mono"
                />
              )}
              <button
                disabled={authBusy}
                type="submit"
                className="w-full border border-white bg-white text-black py-2 font-mono text-xs font-semibold disabled:opacity-50"
              >
                {authStep === "signin"
                  ? "Sign In"
                  : authStep === "signup"
                    ? "Create Account"
                    : "Confirm Code"}
              </button>
            </form>

            <div className="flex items-center justify-between font-mono text-[11px] text-zinc-400 pt-1">
              <button onClick={() => setAuthStep("signin")} className="hover:text-white">
                Sign in
              </button>
              <button onClick={() => setAuthStep("signup")} className="hover:text-white">
                Create account
              </button>
              <button onClick={() => setAuthStep("confirm")} className="hover:text-white">
                Confirm code
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
