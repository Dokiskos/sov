// SOV Party end to end against a running `wrangler dev` (SOV_SERVER, default http://127.0.0.1:8787).
import { test } from "node:test";
import assert from "node:assert/strict";

const base = process.env.SOV_SERVER ?? "http://127.0.0.1:8787";
const call = async (path, { auth, method = "GET", body } = {}) => {
  const r = await fetch(base + path, {
    method,
    headers: { ...(auth ? { authorization: `Bearer ${auth.id}.${auth.token}` } : {}), ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, data: await r.json() };
};
const user = async (p) => (await call("/register", { method: "POST", body: { name: `${p}${Math.random().toString(36).slice(2, 9)}` } })).data;
const befriend = async (x, y) => {
  await call("/friends/request", { auth: x, method: "POST", body: { who: y.code } });
  await call("/friends/accept", { auth: y, method: "POST", body: { id: x.id } });
};
const party = async (who) => (await call("/party", { auth: who })).data;
const act = (who, action, body = {}) => call(`/party/${action}`, { auth: who, method: "POST", body });

test("a party: create, invite, join by code, privacy, one party at a time", async () => {
  const [a, b, c, d] = [await user("pa"), await user("pb"), await user("pc"), await user("pd")];
  await befriend(a, b);
  await befriend(b, c);
  assert.equal((await call("/party")).status, 401, "signed in only");
  assert.deepEqual(await party(a), { party: null, invites: [] });

  const made = (await call("/party", { auth: a, method: "POST", body: {} })).data.party;
  assert.equal(made.leader, a.id);
  assert.equal(made.you_leader, true);
  assert.equal(made.privacy, "friends", "friends of members by default");
  assert.match(made.code, /^[A-Z2-9]{8}$/);
  assert.equal((await call("/party", { auth: a, method: "POST", body: {} })).status, 409, "one party at a time");
  assert.equal((await call("/party", { auth: b, method: "POST", body: { privacy: "everyone" } })).status, 400);

  // friends-only: a stranger with the code is turned away, a friend of a member is let in
  assert.equal((await act(d, "join", { code: made.code })).status, 403);
  assert.equal((await act(d, "join", { code: "NOPE1234" })).status, 404);
  assert.equal((await act(d, "join", { code: "x; drop" })).status, 400);
  const joined = (await act(b, "join", { code: made.code.toLowerCase() })).data.party;
  assert.deepEqual(joined.members.map((m) => m.id), [a.id, b.id]);
  assert.equal(joined.you_leader, false);
  // c is b's friend, not a's: friends of anyone in it count
  assert.equal((await act(c, "join", { code: made.code })).status, 200);
  assert.equal((await act(c, "leave")).status, 200);

  // invites: friends only; the invitee sees it, can decline or accept
  assert.equal((await act(a, "invite", { id: d.id })).status, 403, "only friends can be invited");
  await befriend(a, d);
  assert.equal((await act(a, "invite", { id: b.id })).status, 409, "already in it");
  assert.equal((await act(a, "invite", { id: d.id })).status, 200);
  const inv = (await party(d)).invites;
  assert.equal(inv.length, 1);
  assert.equal(inv[0].from.name, a.name);
  assert.equal(inv[0].members, 2);
  assert.equal((await call("/heartbeat", { auth: d, method: "POST", body: {} })).data.party_invites, 1);
  await act(d, "decline", { party: made.id });
  assert.deepEqual((await party(d)).invites, []);
  assert.equal((await act(d, "accept", { party: made.id })).status, 404, "a declined invite is gone");

  // invite-only: the code alone no longer works, an invite does, and only the leader invites
  assert.equal((await act(b, "settings", { privacy: "invite" })).status, 403, "the leader's call");
  await act(a, "settings", { privacy: "invite" });
  assert.equal((await act(d, "join", { code: made.code })).status, 403);
  assert.equal((await act(b, "invite", { id: c.id })).status, 403, "only the leader invites to an invite-only party");
  await act(a, "invite", { id: d.id });
  assert.equal((await act(d, "accept", { party: made.id })).status, 200);
  assert.equal((await party(d)).party.members.length, 3);

  // someone already in a party must leave it before accepting another
  const other = (await call("/party", { auth: c, method: "POST", body: { privacy: "open" } })).data.party;
  await befriend(c, d);
  await act(c, "invite", { id: d.id });
  assert.equal((await act(d, "accept", { party: other.id })).status, 409);
  assert.equal((await act(d, "join", { code: other.code })).status, 409);
  // an open party takes anyone with the code
  const e = await user("pe");
  assert.equal((await act(e, "join", { code: other.code })).status, 200);

  // a new code: the old one stops working
  const fresh = (await act(a, "settings", { new_code: true })).data.party;
  assert.notEqual(fresh.code, made.code);
  await act(a, "settings", { privacy: "open" });
  assert.equal((await act(e, "leave")).status, 200);
  assert.equal((await act(e, "join", { code: made.code })).status, 404);
  assert.equal((await act(e, "join", { code: fresh.code })).status, 200);
});

test("leader: hands over, removes someone, leaves; the last one out ends the party", async () => {
  const [a, b, c] = [await user("la"), await user("lb"), await user("lc")];
  await befriend(a, b);
  await befriend(a, c);
  const p = (await call("/party", { auth: a, method: "POST", body: { privacy: "friends" } })).data.party;
  await act(b, "join", { code: p.code });
  await act(c, "join", { code: p.code });

  assert.equal((await act(b, "kick", { id: c.id })).status, 403, "only the leader removes people");
  assert.equal((await act(a, "kick", { id: a.id })).status, 404);
  await act(a, "kick", { id: c.id });
  assert.equal((await party(c)).party, null);
  assert.equal((await act(c, "join", { code: p.code })).status, 403, "can't come straight back with the code");
  await act(a, "invite", { id: c.id });
  assert.equal((await act(c, "accept", { party: p.id })).status, 200, "an invite from the leader still works");

  const handed = (await act(a, "leader", { id: b.id })).data.party;
  assert.equal(handed.leader, b.id);
  assert.equal(handed.members.find((m) => m.id === b.id).leader, true);
  assert.equal((await act(a, "settings", { privacy: "open" })).status, 403, "no longer the leader");

  // the leader leaves: the one who joined first after them leads
  await act(b, "leave");
  const after = (await party(a)).party;
  assert.equal(after.leader, a.id);
  assert.deepEqual(after.members.map((m) => m.id), [a.id, c.id]);

  // the party chat is the group's, and it doesn't show among groups
  assert.equal((await call(`/groups/${p.id}/messages`, { auth: c, method: "POST", body: { text: "gg" } })).status, 200);
  assert.equal((await call(`/groups/${p.id}/messages`, { auth: b, method: "POST", body: { text: "hi" } })).status, 403, "only members");
  assert.equal((await call(`/groups/${p.id}/messages`, { auth: a })).data.at(-1).text, "gg");
  assert.equal((await call("/groups", { auth: a })).data.length, 0);
  assert.equal((await call(`/groups/${p.id}/leave`, { auth: c, method: "POST" })).status, 400, "the party's own leave is the way out");

  await act(c, "leave");
  await act(a, "leave");
  assert.equal((await party(a)).party, null);
  assert.equal((await call(`/groups/${p.id}/messages`, { auth: a })).status, 403, "its chat is gone");
  assert.equal((await act(b, "join", { code: p.code })).status, 404, "and so is its code");
});

test("disband, the size limit, and leaving with the account", async () => {
  const a = await user("da");
  const p = (await call("/party", { auth: a, method: "POST", body: { privacy: "open" } })).data.party;
  const others = [];
  for (let i = 0; i < p.max - 1; i++) {
    const o = await user(`dm${i}`);
    others.push(o);
    assert.equal((await act(o, "join", { code: p.code })).status, 200);
  }
  const late = await user("dl");
  const full = await act(late, "join", { code: p.code });
  assert.equal(full.status, 409);
  assert.equal(full.data.error, "This party is full");

  assert.equal((await act(others[0], "disband")).status, 403);
  // the leader deletes the account: the party lives on with a new leader
  assert.equal((await call("/me", { auth: a, method: "DELETE" })).status, 200);
  const left = (await party(others[0])).party;
  assert.equal(left.leader, others[0].id);
  assert.equal(left.members.length, p.max - 1);
  await act(others[0], "disband");
  for (const o of others) assert.equal((await party(o)).party, null);
});

test("party voice shows who is muted, deafened and talking; the leader opens the game lobby", async () => {
  const [a, b] = [await user("va"), await user("vb")];
  await befriend(a, b);
  const p = (await call("/party", { auth: a, method: "POST", body: {} })).data.party;
  await act(b, "join", { code: p.code });

  const callId = (await call("/call", { auth: b, method: "POST", body: { scope: "g", chat: p.id } })).data.id;
  await call(`/call/${callId}/join`, { auth: b, method: "POST" });
  await call(`/call/${callId}/join`, { auth: a, method: "POST" });
  await call(`/call/${callId}/poll`, { auth: a, method: "POST", body: { muted: false, deafened: false, speaking: true } });
  await call(`/call/${callId}/poll`, { auth: b, method: "POST", body: { muted: true, deafened: true, speaking: true } });
  let v = (await party(a)).party;
  assert.deepEqual(v.call, { id: callId, members: 2 });
  assert.deepEqual(v.members.find((m) => m.id === a.id).voice, { muted: false, deafened: false, speaking: true });
  assert.deepEqual(v.members.find((m) => m.id === b.id).voice, { muted: true, deafened: true, speaking: false }, "muted never shows as talking");
  // a poll without a state keeps the last one
  await call(`/call/${callId}/poll`, { auth: a, method: "POST" });
  assert.equal((await party(b)).party.members.find((m) => m.id === a.id).voice.speaking, true);
  const cv = (await call(`/call/${callId}`, { auth: a })).data;
  assert.equal(cv.members.find((m) => m.id === b.id).deafened, true);

  // only the leader picks the game; members get ready; the party stays after the start
  assert.equal((await call("/lobby", { auth: b, method: "POST", body: { scope: "g", chat: p.id, game: "Valheim" } })).status, 403);
  const lobby = (await call("/lobby", { auth: a, method: "POST", body: { scope: "g", chat: p.id, game: "Valheim" } })).data.id;
  assert.equal((await party(b)).party.lobby, lobby);
  await call(`/lobby/${lobby}/join`, { auth: b, method: "POST" });
  await call(`/lobby/${lobby}/ready`, { auth: b, method: "POST", body: { ready: true } });
  assert.equal((await call(`/lobby/${lobby}/start`, { auth: a, method: "POST" })).data.status, "started");
  assert.equal((await party(b)).party.members.length, 2, "the party outlives the game");

  // a member who leaves drops out of the call's indicators once gone, and out of an open lobby
  const next = (await call("/lobby", { auth: a, method: "POST", body: { scope: "g", chat: p.id, game: "Terraria" } })).data.id;
  await call(`/lobby/${next}/join`, { auth: b, method: "POST" });
  await act(b, "leave");
  assert.deepEqual((await call(`/lobby/${next}`, { auth: a })).data.members.map((m) => m.id), [a.id]);
});
