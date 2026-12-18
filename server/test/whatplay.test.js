// "What should we play?" end to end against a running `wrangler dev` (SOV_SERVER, default http://127.0.0.1:8787).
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
const post = (who, path, body = {}) => call(path, { auth: who, method: "POST", body });
const share = (who, games) => post(who, "/me/games", { share: true, games });
const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000));

async function threeInAParty() {
  const [a, b, c] = [await user("wa"), await user("wb"), await user("wc")];
  await befriend(a, b);
  await befriend(a, c);
  const p = (await post(a, "/party")).data.party;
  await post(b, "/party/join", { code: p.code });
  await post(c, "/party/join", { code: p.code });
  return { a, b, c, p };
}

test("shared games: opt-in only, matched across stores, counts and filters", async () => {
  const { a, b, c } = await threeInAParty();
  assert.equal((await call("/party/games")).status, 401);
  // nobody shares yet
  let g = (await call("/party/games", { auth: a })).data;
  assert.deepEqual(g.games, []);
  assert.equal(g.you_share, false);
  assert.equal(g.not_sharing.length, 3);

  // a list that isn't what the app sends is refused whole
  assert.equal((await share(a, [{ key: "Valheim!", name: "Valheim" }])).status, 400);
  assert.equal((await share(a, [{ key: "valheim", name: "" }])).status, 400);
  assert.equal((await post(a, "/me/games", { share: "yes" })).status, 400);
  assert.equal((await share(a, Array.from({ length: 2001 }, (_, i) => ({ key: `g ${i}`, name: `G ${i}` })))).status, 400);

  // the same game from Steam and Epic comes in once, multiplayer if either copy says so
  assert.deepEqual((await share(a, [{ key: "valheim", name: "Valheim", mp: true }, { key: "stardew valley", name: "Stardew Valley", mp: null }, { key: "witcher 3 wild hunt", name: "The Witcher 3: Wild Hunt", mp: false }, { key: "valheim", name: "Valheim (Epic)", mp: null }])).data, { sharing: true, count: 3 });
  await share(b, [{ key: "valheim", name: "Valheim", mp: null }, { key: "stardew valley", name: "Stardew Valley", mp: true }]);
  // c has games but keeps them private
  g = (await call("/party/games", { auth: b })).data;
  assert.equal(g.you_share, true);
  assert.deepEqual(g.sharing.sort(), [a.name, b.name].sort());
  assert.deepEqual(g.not_sharing, [c.name]);
  const byKey = Object.fromEntries(g.games.map((x) => [x.key, x]));
  assert.equal(byKey.valheim.count, 2);
  assert.equal(byKey.valheim.name, "Valheim");
  assert.equal(byKey.valheim.mp, true);
  assert.equal(byKey["stardew valley"].mp, true);
  assert.equal(byKey["witcher 3 wild hunt"].mp, false);
  assert.equal(byKey.valheim.everyone, false, "c doesn't share, so not everyone has it");

  await share(c, [{ key: "valheim", name: "Valheim" }]);
  g = (await call("/party/games", { auth: c })).data;
  assert.equal(g.games[0].key, "valheim", "most owners first");
  assert.equal(g.games[0].everyone, true);

  // turning sharing off takes the whole list away
  assert.deepEqual((await post(c, "/me/games", { share: false })).data, { sharing: false, count: 0 });
  g = (await call("/party/games", { auth: a })).data;
  assert.equal(g.games.find((x) => x.key === "valheim").count, 2);
  // someone outside any party sees nothing
  const d = await user("wd");
  assert.equal((await call("/party/games", { auth: d })).status, 404);
});

test("a vote: leader only, one vote each, counted at the end, the winner gets a lobby that starts when all are ready", async () => {
  const { a, b, c, p } = await threeInAParty();
  await share(a, [{ key: "valheim", name: "Valheim", mp: true }, { key: "terraria", name: "Terraria", mp: true }, { key: "stardew valley", name: "Stardew Valley" }]);
  await share(b, [{ key: "valheim", name: "Valheim" }]);

  assert.equal((await post(b, "/party/poll", { kind: "vote", options: ["valheim", "terraria"] })).status, 403, "the leader starts it");
  assert.equal((await post(a, "/party/poll", { kind: "vote", options: ["valheim"] })).status, 400, "two or more");
  assert.equal((await post(a, "/party/poll", { kind: "vote", options: ["valheim", "minecraft"] })).status, 400, "only shared games");
  assert.equal((await post(a, "/party/poll", { kind: "vote", options: ["valheim", "terraria"], seconds: 5 })).status, 400);
  assert.equal((await post(a, "/party/poll", { kind: "poll", options: ["valheim", "terraria"] })).status, 400);

  let v = (await post(a, "/party/poll", { kind: "vote", options: ["valheim", "terraria", "stardew valley"], seconds: 10 })).data.party.poll;
  assert.equal(v.status, "open");
  assert.equal(v.winner, null);
  assert.ok(v.left > 8 && v.left <= 10);
  assert.deepEqual(v.options.map((o) => o.name), ["Valheim", "Terraria", "Stardew Valley"]);

  assert.equal((await post(b, "/party/poll/vote", { option: "minecraft" })).status, 400);
  await post(a, "/party/poll/vote", { option: "terraria" });
  await post(b, "/party/poll/vote", { option: "terraria" });
  // b changes their mind: still one vote
  v = (await post(b, "/party/poll/vote", { option: "valheim" })).data.party.poll;
  assert.deepEqual(v.options.map((o) => [o.key, o.votes, o.mine]), [["valheim", 1, true], ["terraria", 1, false], ["stardew valley", 0, false]]);
  await post(c, "/party/poll/vote", { option: "valheim" });
  assert.equal((await call("/party", { auth: c })).data.party.poll.voted, 3);

  await sleep(10.5);
  assert.equal((await post(c, "/party/poll/vote", { option: "terraria" })).status, 409, "too late");
  // two members look at once: one lobby only
  const [x, y] = await Promise.all([call("/party", { auth: b }), call("/party", { auth: c })]);
  for (const r of [x, y]) {
    assert.equal(r.data.party.poll.status, "done");
    assert.equal(r.data.party.poll.winner, "valheim");
    assert.equal(r.data.party.poll.tie, false);
  }
  const lobby = (await call("/party", { auth: a })).data.party.lobby;
  assert.ok(lobby);
  assert.equal(x.data.party.poll.lobby, lobby);
  const msgs = (await call(`/groups/${p.id}/messages?after=0`, { auth: b })).data;
  assert.equal(msgs.filter((m) => m.kind === "lobby").length, 1);

  let l = (await call(`/lobby/${lobby}`, { auth: b })).data;
  assert.equal(l.game, "Valheim");
  assert.equal(l.host.id, a.id, "the leader hosts it");
  await post(b, `/lobby/${lobby}/join`);
  await post(c, `/lobby/${lobby}/join`);
  await post(a, `/lobby/${lobby}/ready`, { ready: true });
  l = (await post(b, `/lobby/${lobby}/ready`, { ready: true })).data;
  assert.equal(l.status, "open", "c isn't ready yet");
  l = (await post(c, `/lobby/${lobby}/ready`, { ready: true })).data;
  assert.equal(l.status, "started", "everyone ready: it starts for all");
});

test("a tie is settled at random among the tied, a wheel shows its result only when it stops, and a new poll ends the old one", async () => {
  const { a, b } = await threeInAParty();
  await share(a, [{ key: "valheim", name: "Valheim" }, { key: "terraria", name: "Terraria" }, { key: "factorio", name: "Factorio" }]);
  await post(a, "/party/poll", { kind: "vote", options: ["valheim", "terraria", "factorio"], seconds: 10 });
  await post(a, "/party/poll/vote", { option: "valheim" });
  await post(b, "/party/poll/vote", { option: "terraria" });
  await sleep(10.5);
  const v = (await call("/party", { auth: b })).data.party.poll;
  assert.equal(v.tie, true);
  assert.ok(["valheim", "terraria"].includes(v.winner), "only a tied game can win");

  let w = (await post(a, "/party/poll", { kind: "wheel", options: ["valheim", "factorio"] })).data.party.poll;
  assert.equal(w.kind, "wheel");
  assert.equal(w.winner, null, "not announced while it spins");
  assert.ok(["valheim", "factorio"].includes(w.land), "everyone's wheel lands on the same game");
  assert.equal((await post(b, "/party/poll/vote", { option: "valheim" })).status, 400, "no votes on a wheel");
  // a new one replaces it before it stops
  const again = (await post(a, "/party/poll", { kind: "wheel", options: ["valheim", "terraria"] })).data.party.poll;
  assert.notEqual(again.id, w.id);
  assert.equal((await post(b, "/party/poll/cancel")).status, 403);
  assert.equal((await post(a, "/party/poll/cancel")).status, 200);
  assert.equal((await call("/party", { auth: a })).data.party.poll.status, "cancelled");
  w = (await post(a, "/party/poll", { kind: "wheel", options: ["valheim", "factorio"] })).data.party.poll;
  await sleep(6.5);
  const done = (await call("/party", { auth: b })).data.party;
  assert.equal(done.poll.status, "done");
  assert.equal(done.poll.winner, w.land);
  assert.equal(done.lobby, done.poll.lobby);
  // leaving the party on the last member's way out takes the polls with it
  await post(b, "/party/leave");
  await post(a, "/party/disband");
  assert.equal((await call("/party", { auth: a })).data.party, null);
});
