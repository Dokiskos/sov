// End to end against a running `wrangler dev` (SOV_SERVER, default http://127.0.0.1:8787).
import { test } from "node:test";
import assert from "node:assert/strict";

const base = process.env.SOV_SERVER ?? "http://127.0.0.1:8787";
const call = async (path, { auth, method = "GET", body, raw } = {}) => {
  const r = await fetch(base + path, {
    method,
    headers: { ...(auth ? { authorization: `Bearer ${auth.id}.${auth.token}` } : {}), ...(body ? { "content-type": "application/json" } : {}) },
    body: raw ?? (body ? JSON.stringify(body) : undefined),
  });
  const ct = r.headers.get("content-type") ?? "";
  return { status: r.status, data: ct.includes("json") ? await r.json() : new Uint8Array(await r.arrayBuffer()) };
};
const name = (p) => `${p}${Math.random().toString(36).slice(2, 9)}`;

test("friends find each other, share a clip, and only they can get it", async () => {
  const a = (await call("/register", { method: "POST", body: { name: name("ann") } })).data;
  const b = (await call("/register", { method: "POST", body: { name: name("bob") } })).data;
  const c = (await call("/register", { method: "POST", body: { name: name("cat") } })).data;
  assert.ok(a.token && b.code);
  assert.equal((await call("/register", { method: "POST", body: { name: a.name.toUpperCase() } })).status, 409, "names are unique");
  assert.equal((await call("/register", { method: "POST", body: { name: "a b; drop" } })).status, 400);
  assert.equal((await call("/me", { auth: { id: a.id, token: "0".repeat(64) } })).status, 401, "a wrong token is refused");

  await call("/friends/request", { auth: a, method: "POST", body: { who: b.code } });
  assert.deepEqual((await call("/friends", { auth: b })).data.incoming.map((x) => x.name), [a.name]);
  assert.equal((await call("/heartbeat", { auth: b, method: "POST", body: {} })).data.requests, 1);
  // sharing before the request is accepted is refused
  assert.equal((await call("/clips", { auth: a, method: "POST", body: { name: "early", size: 3, to: [b.id] } })).status, 403);
  await call("/friends/accept", { auth: b, method: "POST", body: { id: a.id } });
  const fa = (await call("/friends", { auth: a })).data.friends;
  assert.equal(fa[0].name, b.name);
  assert.equal(fa[0].online, true);

  const bytes = new Uint8Array([1, 2, 3, 4, 5, 250]);
  const clip = (await call("/clips", { auth: a, method: "POST", body: { name: "Ace!", size: bytes.length, to: [b.id] } })).data;
  assert.equal((await call(`/clips/${clip.id}`, { auth: a, method: "PUT", raw: bytes.slice(0, 3) })).status, 400, "size must match");
  assert.equal((await call(`/clips/${clip.id}`, { auth: a, method: "PUT", raw: bytes })).status, 200);
  assert.equal((await call("/heartbeat", { auth: b, method: "POST", body: { playing: "Subnautica" } })).data.new_clips, 1);
  const inbox = (await call("/inbox", { auth: b })).data;
  assert.equal(inbox[0].sender, a.name);
  assert.ok(inbox[0].expires - inbox[0].created === 7 * 86400);
  assert.deepEqual([...(await call(`/clips/${clip.id}`, { auth: b })).data], [...bytes]);
  assert.equal((await call(`/clips/${clip.id}`, { auth: c })).status, 404, "a stranger can't get it");
  assert.equal((await call("/clips", { auth: a, method: "POST", body: { name: "x", size: 3, to: [c.id] } })).status, 403, "only friends");
  assert.equal((await call("/clips", { auth: a, method: "POST", body: { name: "x", size: 200 * 1024 * 1024, to: [b.id] } })).status, 413);

  // messages: only friends, both ways, unread counts, and the clip shows in the chat
  assert.equal((await call(`/messages/${c.id}`, { auth: a, method: "POST", body: { text: "hi" } })).status, 403);
  await call(`/messages/${b.id}`, { auth: a, method: "POST", body: { text: "  gg wp  " } });
  assert.equal((await call("/heartbeat", { auth: b, method: "POST", body: {} })).data.unread, 2, "the clip and the text");
  const chats = (await call("/chats", { auth: b })).data;
  assert.equal(chats[0].friend, a.id);
  assert.equal(chats[0].unread, 2);
  const msgs = (await call(`/messages/${a.id}`, { auth: b })).data;
  assert.deepEqual(msgs.map((m) => m.kind), ["clip", "text"]);
  assert.equal(msgs[0].clip.name, "Ace!");
  assert.equal(msgs[0].clip.ready, true);
  assert.equal(msgs[1].text, "gg wp");
  assert.equal(msgs[1].mine, false);
  assert.equal((await call("/heartbeat", { auth: b, method: "POST", body: {} })).data.unread, 0, "reading marks them read");
  assert.equal((await call(`/messages/${a.id}?after=${msgs[0].id}`, { auth: b })).data.length, 1, "only newer ones");
  assert.equal((await call(`/messages/${a.id}`, { auth: b, method: "POST", body: { text: "x".repeat(2001) } })).status, 400);

  // pictures: real type only, friends only; reports can't be ganged up (needs MIN_* = 0 on the dev server)
  assert.equal((await call("/avatar", { auth: a, method: "PUT", raw: new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]) })).status, 400);
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 1]);
  assert.equal((await call("/avatar", { auth: a, method: "PUT", raw: png })).status, 200);
  assert.ok((await call("/friends", { auth: b })).data.friends[0].avatar, "a friend sees the version");
  assert.deepEqual([...(await call(`/avatar/${a.id}`, { auth: b })).data], [...png]);
  assert.equal((await call(`/avatar/${a.id}`, { auth: c })).status, 404, "a stranger doesn't");
  const d = (await call("/register", { method: "POST", body: { name: name("dan") } })).data;
  for (const x of [c, d]) {
    await call("/friends/request", { auth: x, method: "POST", body: { who: a.name } });
    await call("/friends/accept", { auth: a, method: "POST", body: { id: x.id } });
  }
  await call("/report", { auth: b, method: "POST", body: { id: a.id } });
  assert.equal((await call(`/avatar/${a.id}`, { auth: b })).status, 404, "the reporter stops seeing it at once");
  assert.equal((await call("/friends", { auth: b })).data.friends[0].avatar, null);
  assert.equal((await call(`/avatar/${a.id}`, { auth: c })).status, 200, "others still do");
  await call("/report", { auth: c, method: "POST", body: { id: a.id } });
  assert.equal((await call(`/avatar/${a.id}`, { auth: d })).status, 200, "two friends can't take it down");
  await call("/report", { auth: d, method: "POST", body: { id: a.id } });
  if (process.env.SOV_STRICT) {
    // the real rules: these accounts and friendships are minutes old, so their reports don't count
    assert.equal((await call(`/avatar/${a.id}`, { auth: a })).status, 200, "brand-new accounts can't take a picture down");
    await call("/avatar", { auth: a, method: "DELETE" });
  } else assert.equal((await call(`/avatar/${a.id}`, { auth: a })).status, 404, "three do");
  const meA = (await call("/me", { auth: a })).data;
  assert.equal(meA.avatar_strikes, process.env.SOV_STRICT ? 0 : 1);
  assert.equal(meA.avatar_blocked, false);
  assert.equal((await call("/avatar", { auth: a, method: "PUT", raw: png })).status, 200, "a new picture is allowed, and starts clean");
  assert.equal((await call(`/avatar/${a.id}`, { auth: b })).status, 200, "the reporter sees the new one");

  await call(`/clips/${clip.id}`, { auth: a, method: "DELETE" });
  assert.equal((await call("/inbox", { auth: b })).data.length, 0, "the sender's delete removes it for everyone");
  await call("/friends/remove", { auth: b, method: "POST", body: { id: a.id } });
  assert.deepEqual((await call("/friends", { auth: a })).data.friends.map((f) => f.name).sort(), [c.name, d.name].sort(), "only the ones added later are left");
});
