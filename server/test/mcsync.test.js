// Minecraft Sync end to end against a running `wrangler dev` (SOV_SERVER, default http://127.0.0.1:8787).
import { test } from "node:test";
import assert from "node:assert/strict";

const base = process.env.SOV_SERVER ?? "http://127.0.0.1:8787";
const call = async (path, { auth, method = "GET", body, raw } = {}) => {
  const r = await fetch(base + path, {
    method,
    headers: { ...(auth ? { authorization: `Bearer ${auth.id}.${auth.token}` } : {}), ...(body || raw ? { "content-type": "application/json" } : {}) },
    body: raw ?? (body ? JSON.stringify(body) : undefined),
  });
  return { status: r.status, data: await r.json() };
};
const user = async (p) => (await call("/register", { method: "POST", body: { name: `${p}${Math.random().toString(36).slice(2, 9)}` } })).data;
const befriend = async (x, y) => {
  await call("/friends/request", { auth: x, method: "POST", body: { who: y.code } });
  await call("/friends/accept", { auth: y, method: "POST", body: { id: x.id } });
};
const post = (who, path, body = {}) => call(path, { auth: who, method: "POST", body });
const manifest = (over = {}) => ({
  v: 1,
  name: "Create with friends",
  kind: "custom",
  mc: "1.20.1",
  loader: "fabric",
  loader_version: "0.15.11",
  mods: [{ project: "AANobbMI", version: "OihdIimA", file: "sodium.jar", sha512: "a".repeat(128), enabled: true }],
  packs: [],
  configs: [],
  local: [],
  ...over,
});

test("a shared profile: only the shape the app sends, seen by friends and group mates only", async () => {
  const [a, b, c] = [await user("ma"), await user("mb"), await user("mc")];
  await befriend(a, b);
  assert.equal((await post(a, "/mc/shares", { manifest: { ...manifest(), v: 2 } })).status, 400);
  assert.equal((await post(a, "/mc/shares", { manifest: manifest({ loader: "rift" }) })).status, 400);
  assert.equal((await post(a, "/mc/shares", { manifest: manifest({ mods: [{ project: "../x", version: "OihdIimA" }] }) })).status, 400);
  assert.equal((await post(a, "/mc/shares", { manifest: manifest({ name: "" }) })).status, 400);
  const big = JSON.stringify({ manifest: manifest({ configs: [{ path: "config/a.json", text: "x".repeat(950_000) }] }) });
  assert.equal((await call("/mc/shares", { auth: a, method: "POST", raw: big })).status, 413);

  const { id } = (await post(a, "/mc/shares", { manifest: manifest() })).data;
  assert.match(id, /^[0-9a-f]{16}$/);
  // the friend sees it with its whole manifest; a stranger gets the same answer as for no profile at all
  const seen = (await call(`/mc/shares/${id}`, { auth: b })).data;
  assert.equal(seen.name, "Create with friends");
  assert.equal(seen.owner.id, a.id);
  assert.equal(seen.mine, false);
  assert.equal(seen.mods, 1);
  assert.equal(seen.manifest.mods[0].project, "AANobbMI");
  assert.equal((await call(`/mc/shares/${id}`, { auth: c })).status, 404);
  assert.equal((await call(`/mc/shares/${"0".repeat(16)}`, { auth: c })).status, 404);

  // only its owner updates or deletes it; an update keeps the id
  assert.equal((await post(b, "/mc/shares", { id, manifest: manifest({ name: "Mine now" }) })).status, 404);
  assert.deepEqual((await post(a, "/mc/shares", { id, manifest: manifest({ name: "Create v2", mods: [] }) })).data, { id });
  assert.equal((await call(`/mc/shares/${id}`, { auth: b })).data.name, "Create v2");
  assert.equal((await call(`/mc/shares/${id}`, { auth: b, method: "DELETE" })).status, 403);
  assert.deepEqual((await call("/mc/shares", { auth: a })).data.map((s) => s.id), [id]);

  // in a chat: a friend gets the card; someone else's profile can't be sent
  assert.equal((await post(b, `/messages/${a.id}`, { mcsync: id })).status, 404);
  assert.equal((await post(a, `/messages/${b.id}`, { mcsync: "nope" })).status, 400);
  assert.equal((await post(a, `/messages/${b.id}`, { mcsync: id })).status, 200);
  const msgs = (await call(`/messages/${a.id}`, { auth: b })).data;
  assert.equal(msgs.slice(-1)[0].kind, "mcsync");
  assert.equal(msgs.slice(-1)[0].mcsync, id);

  assert.equal((await call(`/mc/shares/${id}`, { auth: a, method: "DELETE" })).status, 200);
  assert.equal((await call(`/mc/shares/${id}`, { auth: b })).status, 404);
});

test("the party's Minecraft profile and server: set by the leader, seen by everyone in it", async () => {
  const [a, b, c] = [await user("pa"), await user("pb"), await user("pc")];
  await befriend(a, b);
  await befriend(b, c);
  const p = (await post(a, "/party")).data.party;
  assert.equal(p.mc, null);
  await post(b, "/party/join", { code: p.code });
  await post(c, "/party/join", { code: p.code });
  const { id } = (await post(a, "/mc/shares", { manifest: manifest() })).data;
  const other = (await post(b, "/mc/shares", { manifest: manifest({ name: "B's" }) })).data.id;

  assert.equal((await post(b, "/party/mc", { share: other })).status, 403);
  assert.equal((await post(a, "/party/mc", { share: other })).status, 404);
  assert.equal((await post(a, "/party/mc", { share: id, server: "bad address!" })).status, 400);
  const set = (await post(a, "/party/mc", { share: id, server: "play.example.net:25565" })).data.party;
  assert.equal(set.mc.share.id, id);
  assert.equal(set.mc.server, "play.example.net:25565");
  // c isn't a's friend, but shares the party, so the profile opens for them
  const view = (await call("/party", { auth: c })).data.party;
  assert.equal(view.mc.share.name, "Create with friends");
  assert.equal((await call(`/mc/shares/${id}`, { auth: c })).status, 200);

  // deleting the profile takes it off the party; the server stays
  await call(`/mc/shares/${id}`, { auth: a, method: "DELETE" });
  const after = (await call("/party", { auth: b })).data.party;
  assert.equal(after.mc.share, null);
  assert.equal(after.mc.server, "play.example.net:25565");
  assert.equal((await post(a, "/party/mc", {})).data.party.mc, null);
});

test("someone keeps at most 20 shared profiles; the oldest goes", async () => {
  const a = await user("ka");
  const ids = [];
  for (let i = 0; i < 21; i++) ids.push((await post(a, "/mc/shares", { manifest: manifest({ name: `P${i}` }) })).data.id);
  const list = (await call("/mc/shares", { auth: a })).data;
  assert.equal(list.length, 20);
  assert.ok(!list.some((s) => s.id === ids[0]));
  assert.ok(list.some((s) => s.id === ids[20]));
});
