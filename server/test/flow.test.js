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

test("groups, invites, hosting, notifications and chess between friends", async () => {
  const reg = async (p) => (await call("/register", { method: "POST", body: { name: name(p) } })).data;
  const [a, b, c] = [await reg("gina"), await reg("hugo"), await reg("ivy")];
  for (const x of [b, c]) {
    await call("/friends/request", { auth: a, method: "POST", body: { who: x.code } });
    await call("/friends/accept", { auth: x, method: "POST", body: { id: a.id } });
  }
  // hosting shows on the friends list; a bad address is dropped
  await call("/heartbeat", { auth: a, method: "POST", body: { hosting: { game: "minecraft", address: "cheer-x.tun.ply.gg", name: "SMP" } } });
  assert.deepEqual((await call("/friends", { auth: b })).data.friends[0].hosting, { game: "minecraft", address: "cheer-x.tun.ply.gg", name: "SMP" });
  await call("/heartbeat", { auth: a, method: "POST", body: { hosting: { game: "minecraft", address: "evil; rm -rf" } } });
  assert.equal((await call("/friends", { auth: b })).data.friends[0].hosting, null);

  // an invite in a DM, and the notification feed
  const since = Math.floor(Date.now() / 1000) - 5;
  await call(`/messages/${b.id}`, { auth: a, method: "POST", body: { invite: { game: "terraria", address: "x.ply.gg:7276", name: "World" } } });
  assert.equal((await call(`/messages/${b.id}`, { auth: a, method: "POST", body: { invite: { game: "doom", address: "x" } } })).status, 400);
  const hb = (await call("/heartbeat", { auth: b, method: "POST", body: { since } })).data;
  assert.equal(hb.latest[0].kind, "invite");
  assert.equal(hb.latest[0].sender, a.name);
  const dm = (await call(`/messages/${a.id}`, { auth: b })).data;
  assert.deepEqual(dm.at(-1).invite, { game: "terraria", address: "x.ply.gg:7276", name: "World" });

  // a group: create, talk, unread, a clip to everyone, leave
  assert.equal((await call("/groups", { auth: b, method: "POST", body: { name: "x", members: [c.id] } })).status, 403, "only your friends");
  const g = (await call("/groups", { auth: a, method: "POST", body: { name: "Squad", members: [b.id, c.id] } })).data;
  await call(`/groups/${g.id}/messages`, { auth: a, method: "POST", body: { text: "tonight?" } });
  await call(`/groups/${g.id}/messages`, { auth: b, method: "POST", body: { text: "yes" } });
  const gc = (await call("/groups", { auth: c })).data[0];
  assert.equal(gc.name, "Squad");
  assert.equal(gc.unread, 2);
  assert.equal(gc.members.length, 3);
  assert.deepEqual((await call(`/groups/${g.id}/messages`, { auth: c })).data.map((m) => [m.sender.name, m.text]), [[a.name, "tonight?"], [b.name, "yes"]]);
  assert.equal((await call("/groups", { auth: c })).data[0].unread, 0, "reading clears it");
  const clip = (await call("/clips", { auth: c, method: "POST", body: { name: "Group clip", size: 3, group: g.id } })).data;
  await call(`/clips/${clip.id}`, { auth: c, method: "PUT", raw: new Uint8Array([9, 9, 9]) });
  const gm = (await call(`/groups/${g.id}/messages`, { auth: a })).data;
  assert.equal(gm.at(-1).clip.name, "Group clip");
  assert.deepEqual([...(await call(`/clips/${clip.id}`, { auth: b })).data], [9, 9, 9], "every member can get it");
  await call(`/groups/${g.id}/leave`, { auth: c, method: "POST" });
  assert.equal((await call(`/groups/${g.id}/messages`, { auth: c })).status, 403);

  // chess: invite (as a DM), accept, moves only in turn, end
  const game = (await call("/chess", { auth: a, method: "POST", body: { friend: b.id, clock: "1+1" } })).data;
  assert.equal((await call(`/messages/${a.id}`, { auth: b })).data.at(-1).chess, game.id);
  assert.equal((await call(`/chess/${game.id}/accept`, { auth: a, method: "POST" })).status, 400, "the inviter can't accept");
  const v = (await call(`/chess/${game.id}/accept`, { auth: b, method: "POST" })).data;
  assert.equal(v.status, "playing");
  const white = v.white.id === a.id ? a : b;
  const black = white === a ? b : a;
  assert.equal((await call(`/chess/${game.id}/move`, { auth: black, method: "POST", body: { ply: 0, uci: "e7e5" } })).status, 409, "not black's turn");
  assert.equal((await call(`/chess/${game.id}/move`, { auth: white, method: "POST", body: { ply: 0, uci: "e2e4; drop" } })).status, 400);
  assert.equal(v.clock, "1+1");
  const move = uci => call("/chess/" + game.id + "/move", { auth: white, method: "POST", body: { ply: 0, uci } });
  assert.equal((await move("e2e5")).status, 400);
  const played = (await move("e2e4")).data;
  assert.ok(played.time.w > 0 && played.time.w <= 61000);
  assert.equal(played.time.b, 60000);
  assert.equal((await call(`/chess/${game.id}/move`, { auth: white, method: "POST", body: { ply: 1, uci: "d2d4" } })).status, 409, "no two in a row");
  await call(`/chess/${game.id}/move`, { auth: black, method: "POST", body: { ply: 1, uci: "e7e5" } });
  assert.deepEqual((await call(`/chess/${game.id}`, { auth: c })).status, 404, "others can't see it");
  const end = (await call(`/chess/${game.id}/end`, { auth: black, method: "POST", body: { winner: white === a ? (v.you === "w" ? "w" : "w") : "w", reason: "resign" } })).data;
  assert.deepEqual([end.status, end.moves], ["over", ["e2e4", "e7e5"]]);
});

test("reactions, typing, play time and the weekly board", async () => {
  const reg = async (p) => (await call("/register", { method: "POST", body: { name: name(p) } })).data;
  const [a, b, c] = [await reg("jo"), await reg("kim"), await reg("lee")];
  await call("/friends/request", { auth: a, method: "POST", body: { who: b.code } });
  await call("/friends/accept", { auth: b, method: "POST", body: { id: a.id } });
  const m = (await call(`/messages/${b.id}`, { auth: a, method: "POST", body: { text: "gg" } })).data;

  // reactions toggle; only the chat's people, only known emojis, only that chat's messages
  await call("/react", { auth: b, method: "POST", body: { scope: "d", chat: a.id, msg: m.id, emoji: "🔥" } });
  await call("/react", { auth: a, method: "POST", body: { scope: "d", chat: b.id, msg: m.id, emoji: "🔥" } });
  let st = (await call(`/chat-state?scope=d&chat=${b.id}`, { auth: a })).data;
  assert.deepEqual(st.reactions.map((r) => [r.msg, r.emoji, r.count, r.mine]), [[m.id, "🔥", 2, true]]);
  await call("/react", { auth: a, method: "POST", body: { scope: "d", chat: b.id, msg: m.id, emoji: "🔥" } });
  assert.equal((await call(`/chat-state?scope=d&chat=${b.id}`, { auth: a })).data.reactions[0].count, 1, "pressing again takes it back");
  for (const e of ["🤡", "👍🏽", "👨‍👩‍👧", "🇹🇷", "1️⃣"]) assert.equal((await call("/react", { auth: a, method: "POST", body: { scope: "d", chat: b.id, msg: m.id, emoji: e } })).status, 200, e);
  for (const e of ["lol", "🔥<script>", "", "🔥 x"]) assert.equal((await call("/react", { auth: a, method: "POST", body: { scope: "d", chat: b.id, msg: m.id, emoji: e } })).status, 400, e);
  assert.equal((await call("/react", { auth: c, method: "POST", body: { scope: "d", chat: a.id, msg: m.id, emoji: "🔥" } })).status, 400, "a stranger can't");
  assert.equal((await call(`/chat-state?scope=d&chat=${a.id}`, { auth: c })).status, 400);

  // typing shows to the other side only
  await call("/typing", { auth: a, method: "POST", body: { scope: "d", chat: b.id } });
  assert.deepEqual((await call(`/chat-state?scope=d&chat=${a.id}`, { auth: b })).data.typing, [a.name]);
  assert.deepEqual((await call(`/chat-state?scope=d&chat=${b.id}`, { auth: a })).data.typing, []);

  // play time adds up between heartbeats while the same game runs
  await call("/heartbeat", { auth: a, method: "POST", body: { playing: "Subnautica" } });
  await new Promise((r) => setTimeout(r, 2100));
  await call("/heartbeat", { auth: a, method: "POST", body: { playing: "Subnautica" } });
  const board = (await call("/leaderboard", { auth: b })).data;
  assert.equal(board[0].name, a.name);
  assert.ok(board[0].seconds >= 2 && board[0].seconds <= 4, String(board[0].seconds));
  assert.equal(board[0].top, "Subnautica");
  const p = (await call(`/profile/${a.id}`, { auth: b })).data;
  assert.equal(p.week[0].game, "Subnautica");
  assert.ok(p.friends_since);
  assert.equal((await call(`/profile/${a.id}`, { auth: c })).status, 404, "strangers can't see it");
});

test("deleting my account removes me and what I left with friends", async () => {
  const reg = async (p) => (await call("/register", { method: "POST", body: { name: name(p) } })).data;
  const [a, b] = [await reg("del"), await reg("stay")];
  await call("/friends/request", { auth: a, method: "POST", body: { who: b.code } });
  await call("/friends/accept", { auth: b, method: "POST", body: { id: a.id } });
  await call(`/messages/${b.id}`, { auth: a, method: "POST", body: { text: "bye" } });
  const g = (await call("/groups", { auth: a, method: "POST", body: { name: "Duo", members: [b.id] } })).data;
  assert.equal((await call("/me", { auth: a, method: "DELETE" })).status, 200);
  assert.equal((await call("/me", { auth: a })).status, 401, "the token is gone");
  assert.equal((await call("/friends", { auth: b })).data.friends.length, 0);
  assert.equal((await call("/chats", { auth: b })).data.length, 0, "our messages are gone");
  assert.equal((await call("/register", { method: "POST", body: { name: a.name } })).status, 200, "the name is free again");
  if (g?.id) assert.ok((await call(`/groups/${g.id}/messages`, { auth: b })).status < 500);
});

test("status, what friends see, replies, edits, deletes and pins", async () => {
  const reg = async (p) => (await call("/register", { method: "POST", body: { name: name(p) } })).data;
  const [a, b, c] = [await reg("sun"), await reg("moon"), await reg("star")];
  await call("/friends/request", { auth: a, method: "POST", body: { who: b.code } });
  await call("/friends/accept", { auth: b, method: "POST", body: { id: a.id } });
  const host = { name: "Island", address: "x.joinmc.link", game: "minecraft" };
  await call("/heartbeat", { auth: a, method: "POST", body: { playing: "Subnautica", hosting: host } });
  const seen = async () => (await call("/friends", { auth: b })).data.friends[0];

  // do not disturb and a custom status show to friends
  assert.equal((await call("/presence", { auth: a, method: "POST", body: { status: "dnd", custom_status: "  ranked grind " } })).status, 200);
  let f = await seen();
  assert.equal(f.status, "dnd");
  assert.equal(f.custom_status, "ranked grind");
  assert.equal(f.playing, "Subnautica");
  assert.equal((await call("/me", { auth: a })).data.status, "dnd");
  assert.equal((await call("/presence", { auth: a, method: "POST", body: { status: "away" } })).status, 400);
  assert.equal((await call("/presence", { auth: a, method: "POST", body: { custom_status: "x".repeat(81) } })).status, 400);

  // hiding the game and the server takes them away at once, and keeps them away
  await call("/presence", { auth: a, method: "POST", body: { share_game: false, share_server: false } });
  f = await seen();
  assert.equal(f.playing, null);
  assert.equal(f.hosting, null);
  await call("/heartbeat", { auth: a, method: "POST", body: { playing: "Subnautica", hosting: host } });
  assert.equal((await seen()).playing, null);
  assert.equal((await seen()).custom_status, "ranked grind", "only the fields sent change");

  // invisible looks offline
  await call("/presence", { auth: a, method: "POST", body: { status: "invisible" } });
  f = await seen();
  assert.equal(f.online, false);
  assert.equal(f.status, "offline");
  assert.equal(f.seen, null);
  await call("/presence", { auth: a, method: "POST", body: { status: "online", share_game: true } });
  await call("/heartbeat", { auth: a, method: "POST", body: { playing: "Subnautica", away: true } });
  assert.equal((await seen()).playing, "Subnautica");
  assert.equal((await seen()).status, "idle", "away from the PC shows as idle");
  await call("/heartbeat", { auth: a, method: "POST", body: { playing: "Subnautica" } });
  assert.equal((await seen()).status, "online");

  // replies point at a message of the same chat
  const first = (await call(`/messages/${b.id}`, { auth: a, method: "POST", body: { text: "who's up" } })).data;
  await call(`/messages/${a.id}`, { auth: b, method: "POST", body: { text: "me!", reply_to: first.id } });
  await call(`/messages/${a.id}`, { auth: b, method: "POST", body: { text: "stray", reply_to: 999999 } });
  let ms = (await call(`/messages/${b.id}`, { auth: a })).data;
  assert.deepEqual(ms[1].reply, { id: first.id, name: a.name, text: "who's up" });
  assert.equal(ms[2].reply, null);

  // edit and delete only my own; pin any
  const msg = { scope: "d", chat: b.id, msg: first.id };
  assert.equal((await call("/message", { auth: b, method: "PATCH", body: { scope: "d", chat: a.id, msg: first.id, text: "hacked" } })).status, 403);
  assert.equal((await call("/message", { auth: a, method: "PATCH", body: { ...msg, text: "who's up for a game" } })).status, 200);
  assert.equal((await call("/message", { auth: c, method: "POST", body: { scope: "d", chat: a.id, msg: first.id } })).status, 400, "strangers can't pin");
  assert.deepEqual((await call("/message", { auth: b, method: "POST", body: { scope: "d", chat: a.id, msg: first.id } })).data, { pinned: true });
  ms = (await call(`/messages/${b.id}`, { auth: a })).data;
  assert.equal(ms[0].text, "who's up for a game");
  assert.equal(ms[0].edited, true);
  assert.equal(ms[0].pinned, true);
  assert.equal(ms[1].reply.text, "who's up for a game");
  assert.equal((await call("/message", { auth: a, method: "DELETE", body: msg })).status, 200);
  ms = (await call(`/messages/${b.id}`, { auth: a })).data;
  assert.equal(ms.length, 2);
  assert.equal(ms[0].reply.name, null, "a reply to a deleted message stays, without it");

  // the same in a group
  const g = (await call("/groups", { auth: a, method: "POST", body: { name: "Duo", members: [b.id] } })).data;
  const gm = (await call(`/groups/${g.id}/messages`, { auth: a, method: "POST", body: { text: "hi all" } })).data;
  await call(`/groups/${g.id}/messages`, { auth: b, method: "POST", body: { text: "yo", reply_to: gm.id } });
  await call("/message", { auth: b, method: "POST", body: { scope: "g", chat: g.id, msg: gm.id } });
  const gs = (await call(`/groups/${g.id}/messages`, { auth: a })).data;
  assert.equal(gs[0].pinned, true);
  assert.equal(gs[1].reply.text, "hi all");
});

test("searching a chat finds its text messages only, for people in it", async () => {
  const reg = async (p) => (await call("/register", { method: "POST", body: { name: name(p) } })).data;
  const [a, b, c] = [await reg("find"), await reg("seek"), await reg("lost")];
  await call("/friends/request", { auth: a, method: "POST", body: { who: b.code } });
  await call("/friends/accept", { auth: b, method: "POST", body: { id: a.id } });
  for (const text of ["gg ez", "100% done", "nothing here", "GG again"]) await call(`/messages/${b.id}`, { auth: a, method: "POST", body: { text } });
  const find = (auth, chat, q, scope = "d") => call("/search", { auth, method: "POST", body: { scope, chat, q } });
  const hits = (await find(b, a.id, "gg")).data;
  assert.deepEqual(hits.map((h) => h.text), ["GG again", "gg ez"], "newest first, any case");
  assert.equal(hits[0].sender, a.id);
  assert.deepEqual((await find(b, a.id, "0%")).data.map((h) => h.text), ["100% done"], "% is a letter, not a wildcard");
  assert.equal((await find(a, b.id, "g")).status, 400, "at least 2 letters");
  assert.equal((await find(c, a.id, "gg")).status, 400, "strangers can't search");
  const g = (await call("/groups", { auth: a, method: "POST", body: { name: "Find", members: [b.id] } })).data;
  await call(`/groups/${g.id}/messages`, { auth: b, method: "POST", body: { text: "meet at spawn" } });
  assert.deepEqual((await find(a, g.id, "spawn", "g")).data.map((h) => h.text), ["meet at spawn"]);
  assert.equal((await find(c, g.id, "spawn", "g")).status, 400);
});

test("bio, banner and badges on the profile; game lobbies in a chat", async () => {
  const reg = async (p) => (await call("/register", { method: "POST", body: { name: name(p) } })).data;
  const [a, b, c] = [await reg("host"), await reg("mate"), await reg("odd")];
  await call("/friends/request", { auth: a, method: "POST", body: { who: b.code } });
  await call("/friends/accept", { auth: b, method: "POST", body: { id: a.id } });

  // bio and banner: only the fields sent change, both checked
  assert.equal((await call("/presence", { auth: a, method: "POST", body: { bio: "  builds castles ", banner: "sunset" } })).status, 200);
  assert.equal((await call("/presence", { auth: a, method: "POST", body: { bio: "x".repeat(191) } })).status, 400);
  assert.equal((await call("/presence", { auth: a, method: "POST", body: { banner: "http://evil" } })).status, 400);
  await call("/presence", { auth: a, method: "POST", body: { status: "dnd" } });
  let me = (await call("/me", { auth: a })).data;
  assert.equal(me.bio, "builds castles");
  assert.equal(me.banner, "sunset");
  const prof = (await call(`/profile/${a.id}`, { auth: b })).data;
  assert.equal(prof.bio, "builds castles");
  assert.equal(prof.banner, "sunset");
  assert.ok(prof.badges.includes("early"));
  assert.ok(!prof.badges.includes("social"));
  assert.equal((await call(`/profile/${a.id}`, { auth: c })).status, 404, "strangers see no profile");
  await call("/presence", { auth: a, method: "POST", body: { bio: "", banner: "" } });
  me = (await call("/me", { auth: a })).data;
  assert.equal(me.bio, null);
  assert.equal(me.banner, null);

  // a lobby in a DM: the friend joins, a stranger can't see it, only the host starts it
  assert.equal((await call("/lobby", { auth: a, method: "POST", body: { scope: "d", chat: c.id, game: "Terraria" } })).status, 400, "not a friend");
  const { id } = (await call("/lobby", { auth: a, method: "POST", body: { scope: "d", chat: b.id, game: "Terraria" } })).data;
  const ms = (await call(`/messages/${a.id}`, { auth: b })).data;
  assert.equal(ms.at(-1).kind, "lobby");
  assert.equal(ms.at(-1).lobby, id);
  assert.equal((await call(`/lobby/${id}`, { auth: c })).status, 404);
  assert.equal((await call(`/lobby/${id}/join`, { auth: c, method: "POST" })).status, 404);
  let l = (await call(`/lobby/${id}/join`, { auth: b, method: "POST" })).data;
  assert.deepEqual(l.members.map((m) => m.id), [a.id, b.id]);
  assert.equal(l.you_in, true);
  assert.equal(l.you_host, false);
  const markReady = (ready) => call(`/lobby/${id}/ready`, { auth: b, method: "POST", body: { ready } });
  assert.equal((await markReady(true)).data.ready, 1);
  const hostView = (await call(`/lobby/${id}`, { auth: a })).data;
  assert.equal(hostView.you_ready, false);
  assert.equal(hostView.members.find(m => m.id === b.id).ready, true);
  assert.equal((await markReady(false)).data.ready, 0);
  assert.equal((await call(`/lobby/${id}/start`, { auth: b, method: "POST" })).status, 403);
  l = (await call(`/lobby/${id}/start`, { auth: a, method: "POST" })).data;
  assert.equal(l.status, "started");
  assert.equal((await markReady(true)).status, 400);
  assert.equal((await call(`/lobby/${id}/join`, { auth: b, method: "POST" })).status, 400, "started lobbies are shut");

  // in a group, and the host deleting their account takes their lobbies
  const g = (await call("/groups", { auth: b, method: "POST", body: { name: "Squad", members: [a.id] } })).data;
  const gl = (await call("/lobby", { auth: a, method: "POST", body: { scope: "g", chat: g.id, game: "Minecraft" } })).data;
  assert.equal((await call(`/groups/${g.id}/messages`, { auth: b })).data.at(-1).lobby, gl.id);
  assert.equal((await call(`/lobby/${gl.id}/join`, { auth: b, method: "POST" })).data.members.length, 2);
  assert.equal((await call("/me", { auth: a, method: "DELETE" })).status, 200);
  assert.equal((await call(`/lobby/${gl.id}`, { auth: b })).status, 404);
});

test("voice calls: ringing, joining, relaying setup between the two, hanging up", async () => {
  const reg = async (p) => (await call("/register", { method: "POST", body: { name: name(p) } })).data;
  const [a, b, c] = [await reg("ring"), await reg("pick"), await reg("nosy")];
  await call("/friends/request", { auth: a, method: "POST", body: { who: b.code } });
  await call("/friends/accept", { auth: b, method: "POST", body: { id: a.id } });
  const ring = async (who) => (await call("/heartbeat", { auth: who, method: "POST", body: {} })).data.ringing;

  assert.equal((await call("/call", { auth: a, method: "POST", body: { scope: "d", chat: c.id } })).status, 400, "only friends");
  const { id } = (await call("/call", { auth: a, method: "POST", body: { scope: "d", chat: b.id } })).data;
  assert.deepEqual(await ring(b), [], "nobody is in it yet");
  await call(`/call/${id}/join`, { auth: a, method: "POST" });
  assert.deepEqual(await ring(b), [{ id, from: a.name, chat: a.id, group: null }]);
  assert.deepEqual(await ring(a), [], "not my own call");
  assert.equal((await call(`/call/${id}`, { auth: c })).status, 404, "strangers can't see it");
  assert.equal((await call(`/call/${id}/join`, { auth: c, method: "POST" })).status, 404);
  assert.equal((await call("/call", { auth: b, method: "POST", body: { scope: "d", chat: a.id } })).data.id, id, "one call per chat");
  assert.deepEqual((await call(`/chat-state?scope=d&chat=${a.id}`, { auth: b })).data.call, { id, members: 1 });

  // do not disturb: no ringing
  await call("/presence", { auth: b, method: "POST", body: { status: "dnd" } });
  assert.deepEqual(await ring(b), []);
  await call("/presence", { auth: b, method: "POST", body: { status: "online" } });

  const joined = (await call(`/call/${id}/join`, { auth: b, method: "POST" })).data;
  assert.deepEqual(joined.members.map((m) => m.id), [a.id, b.id]);
  assert.deepEqual(await ring(b), [], "answered");
  assert.equal((await call(`/call/${id}/signal`, { auth: b, method: "POST", body: { to: c.id, data: "x" } })).status, 409, "only to someone in the call");
  await call(`/call/${id}/signal`, { auth: b, method: "POST", body: { to: a.id, data: '{"sdp":1}' } });
  await call(`/call/${id}/signal`, { auth: b, method: "POST", body: { to: a.id, data: '{"ice":2}' } });
  let p = (await call(`/call/${id}/poll`, { auth: a, method: "POST" })).data;
  assert.deepEqual(p.signals, [{ from: b.id, data: '{"sdp":1}' }, { from: b.id, data: '{"ice":2}' }]);
  p = (await call(`/call/${id}/poll`, { auth: a, method: "POST" })).data;
  assert.deepEqual(p.signals, [], "each signal once");
  assert.equal(p.members.length, 2);

  await call(`/call/${id}/leave`, { auth: b, method: "POST" });
  assert.equal((await call(`/call/${id}/poll`, { auth: b, method: "POST" })).status, 409);
  await call(`/call/${id}/leave`, { auth: a, method: "POST" });
  assert.equal((await call(`/call/${id}`, { auth: a })).data.ended, true, "the last one out ends it");
  assert.equal((await call(`/call/${id}/join`, { auth: a, method: "POST" })).status, 400);
  assert.equal((await call(`/chat-state?scope=d&chat=${a.id}`, { auth: b })).data.call, null);
});
