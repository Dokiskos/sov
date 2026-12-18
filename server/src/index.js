// SOV's friends and clip sharing, on Cloudflare Workers (D1 for people, R2 for clips).
// Device accounts may opt into verified email recovery.
// Every request but /register carries "Authorization: Bearer <id>.<token>".

import { Chess } from "chess.js";

const DAY = 86400;
const KEEP = 7 * DAY; // shared clips last a week
const MAX_CLIP = 95 * 1024 * 1024; // the Workers free plan takes up to 100 MB per request
const QUOTA = 1024 * 1024 * 1024; // each person's clips at a time
const ONLINE = 150; // seconds since the last heartbeat
const MAX_TEXT = 2000;
const MC_SHARE_MAX = 20; // a person's shared Minecraft profiles; the oldest goes past this
const MC_SHARE_BYTES = 900_000;
const MC_MODS_MAX = 400;
const MC_LOADERS = ["vanilla", "fabric", "forge", "neo_forge", "quilt"];
const MODRINTH_ID = /^[A-Za-z0-9]{8}$/;
const SERVER_ADDRESS = /^[A-Za-z0-9.-]{3,100}(:[0-9]{2,5})?$/;
const KEEP_MESSAGES = 180 * DAY;
const MAX_AVATAR = 300 * 1024;
/** One emoji (with its skin tone, ZWJ sequence or flag), nothing else. */
export const isEmoji = (e) =>
  typeof e === "string" && e.length > 0 && e.length <= 32 && !/[A-Za-z<>"'`\\\s]/.test(e) && /^(\p{Extended_Pictographic}|\p{Regional_Indicator}|[#*0-9]\uFE0F?\u20E3)/u.test(e);
const STATUSES = ["online", "idle", "dnd", "invisible"];
const MAX_CUSTOM = 80;
const MAX_BIO = 190;
const BANNERS = ["sunset", "ocean", "forest", "sakura", "midnight", "gold", "ember"]; // none: the top game's art
const EARLY_UNTIL = 1798761600; // 2027-01-01: the "early" badge
const EXPLORER_MIN = 1800; // a game counts toward "explorer" after 30 minutes
const LOBBY_MAX = 10;
const PARTY_MAX = 8;
const PARTY_PRIVACY = ["open", "friends", "invite"]; // anyone with the code, friends of someone in it, invited only
const PARTY_INVITE_TTL = DAY; // an invite nobody answered goes after a day
const PARTY_KICK_HOLD = 600; // someone the leader removed can't come back with the code for 10 minutes
const SHARE_MAX = 2000; // games one person can share
const GAME_KEY = /^[a-z0-9]+( [a-z0-9]+)*$/; // what the app makes of a name so Steam's and Epic's copies match
const POLL_OPTIONS = [2, 12];
const POLL_SECONDS = [10, 120];
const WHEEL_SPIN = 6; // seconds everyone watches the wheel before it stops
const CALL_MAX = 5; // everyone connects to everyone: more costs each PC too much upload
const CALL_STALE = 20; // seconds without a poll before a caller counts as gone
const RING = 45; // seconds a new call rings
const MAX_SIGNAL = 20000;
const TYPING = 6; // seconds "is typing" lasts after the last key
/** Weeks counted from a Monday (1970-01-05), so a week runs Monday to Sunday (UTC). */
export const weekOf = (t) => Math.floor((t - 4 * DAY) / (7 * DAY));
// A picture comes down only when several established friends report it, and a removal is a strike,
// not a ban: three strikes block pictures. Two friends ganging up can't take someone's picture away.
const REPORTS_TO_REMOVE = 3;
const STRIKES_TO_BLOCK = 3;

const json = (v, status = 200) => new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } });
const fail = (msg, status = 400) => json({ error: msg }, status);
const now = () => Math.floor(Date.now() / 1000);

function rand(bytes) {
  const b = crypto.getRandomValues(new Uint8Array(bytes));
  return [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
}
async function sha256(s) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, "0")).join("");
}
/** A friend code people can read out: 8 letters and digits without look-alikes. */
function friendCode() {
  const abc = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const b = crypto.getRandomValues(new Uint8Array(8));
  return [...b].map((x) => abc[x % abc.length]).join("");
}
/** The picture's type from its first bytes (what it claims doesn't count). */
export function imageType(b) {
  if (b.length > 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "image/webp";
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  return null;
}
export const validName = (n) => typeof n === "string" && /^[A-Za-z0-9_]{3,20}$/.test(n);
const pair = (x, y) => (x < y ? [x, y] : [y, x]);

async function me(req, env) {
  const m = /^Bearer ([0-9a-f]{16})\.([0-9a-f]{64})$/.exec(req.headers.get("authorization") ?? "");
  if (!m) return null;
  const u = await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(m[1]).first();
  return u && u.token_hash === (await sha256(m[2])) ? u : null;
}

// a call's chat: a group's id, or for a DM both ids joined (a < b)
const callChat = (scope, me, chat) => (scope === "d" ? pair(me, chat).join("") : chat);

/** Calls in my chats that I'm not in yet, started in the last RING seconds. */
async function ringing(env, me) {
  const rows = await env.DB.prepare(
    `SELECT c.id, c.scope, c.chat, c.host, u.name AS host_name, g.name AS grp_name FROM calls c JOIN users u ON u.id = c.host LEFT JOIN groups g ON c.scope = 'g' AND g.id = c.chat
     WHERE c.ended IS NULL AND c.created > ?2 AND c.host != ?1 AND NOT EXISTS (SELECT 1 FROM call_members m WHERE m.call = c.id AND m.user = ?1)
       AND EXISTS (SELECT 1 FROM call_members m WHERE m.call = c.id AND m.seen > ?3)
       AND ((c.scope = 'd' AND (substr(c.chat, 1, 16) = ?1 OR substr(c.chat, 17, 16) = ?1)) OR (c.scope = 'g' AND EXISTS (SELECT 1 FROM group_members gm WHERE gm.grp = c.chat AND gm.user = ?1)))`,
  ).bind(me, now() - RING, now() - CALL_STALE).all();
  // for a DM the chat is the caller; for a group, the group
  return rows.results.map((r) => ({ id: r.id, from: r.host_name, chat: r.scope === "d" ? r.host : r.chat, group: r.grp_name ?? null }));
}

async function areFriends(env, x, y) {
  const [a, b] = pair(x, y);
  return !!(await env.DB.prepare("SELECT 1 FROM friends WHERE a = ? AND b = ? AND accepted = 1").bind(a, b).first());
}

/** Someone may open a shared Minecraft profile: its owner, a friend, or someone in a group or party with them. */
async function canSeeShare(env, viewer, owner) {
  if (viewer === owner || (await areFriends(env, viewer, owner))) return true;
  return !!(await env.DB.prepare("SELECT 1 FROM group_members a JOIN group_members b ON a.grp = b.grp WHERE a.user = ? AND b.user = ? LIMIT 1").bind(viewer, owner).first());
}

/** A Minecraft Sync manifest's outline, checked on the way in (the app checks every field before using one). */
function mcManifest(text) {
  if (typeof text !== "string" || text.length > MC_SHARE_BYTES) return "That profile is too big to share";
  let m;
  try {
    m = JSON.parse(text);
  } catch {
    return "That profile doesn't look right";
  }
  const bad = "That profile doesn't look right";
  if (!m || typeof m !== "object" || m.v !== 1) return bad;
  if (typeof m.name !== "string" || !m.name.trim() || m.name.length > 64) return bad;
  if (typeof m.mc !== "string" || !/^[0-9A-Za-z._-]{1,32}$/.test(m.mc) || !MC_LOADERS.includes(m.loader)) return bad;
  if (!Array.isArray(m.mods) || m.mods.length > MC_MODS_MAX) return bad;
  if (m.mods.some((x) => !x || !MODRINTH_ID.test(x.project) || !MODRINTH_ID.test(x.version))) return bad;
  return m;
}

const shareCard = (r) => ({ id: r.id, owner: { id: r.owner, name: r.owner_name ?? null }, name: r.name, mc: r.mc, loader: r.loader, mods: r.mods, updated: r.updated });

/** An invite to a server: the game, its address, and the server's name. */
function invite(v) {
  if (!v || typeof v !== "object") return null;
  const { game, address, name } = v;
  if (!["minecraft", "terraria"].includes(game)) return null;
  if (typeof address !== "string" || !/^[A-Za-z0-9.-]{3,100}(:[0-9]{2,5})?$/.test(address)) return null;
  const n = typeof name === "string" ? name.slice(0, 60) : "";
  return JSON.stringify({ game, address, name: n });
}
/** A message body from {text} or {invite}: [kind, body] or an error string. */
/** [kind, body, reply_to] or an error. */
function messageBody(b) {
  const reply = Number.isInteger(b.reply_to) ? b.reply_to : null;
  if (b.invite) return invite(b.invite) ? ["invite", invite(b.invite), reply] : "Invalid invite";
  // a shared Minecraft profile: its id; the sender must own it (checked where it's sent)
  if (b.mcsync !== undefined) return typeof b.mcsync === "string" && /^[0-9a-f]{16}$/.test(b.mcsync) ? ["mcsync", b.mcsync, reply] : "Unknown profile";
  if (typeof b.text !== "string" || !b.text.trim()) return "Empty message";
  if (b.text.length > MAX_TEXT) return "Messages can be up to 2000 characters";
  return ["text", b.text.trim(), reply];
}
/** What a message row adds since 2.0.1: edits, pins and the message it answers. */
const extras = (r) => ({
  edited: !!r.edited,
  pinned: !!r.pinned,
  reply: r.reply_to ? { id: r.reply_to, name: r.reply_name ?? null, text: r.reply_kind === "text" ? String(r.reply_body).slice(0, 140) : r.reply_kind ?? null } : null,
});
async function member(env, grp, user) {
  return !!(await env.DB.prepare("SELECT 1 FROM group_members WHERE grp = ? AND user = ?").bind(grp, user).first());
}

// ---- SOV Party: a group of kind 'party'; its chat, voice and lobbies are the group's ----

/** The party `user` is in, or null. */
async function partyOf(env, user) {
  return env.DB.prepare(
    "SELECT g.id, g.owner, p.code, p.privacy, p.mc_share, p.mc_server FROM group_members m JOIN groups g ON g.id = m.grp AND g.kind = 'party' JOIN parties p ON p.id = g.id WHERE m.user = ?",
  ).bind(user).first();
}

/** Everything of a party goes: chat, invites, open lobbies and a live call end. */
async function partyDelete(env, id) {
  const q = (sql, ...a) => env.DB.prepare(sql).bind(...a);
  await env.DB.batch([
    q("UPDATE lobbies SET status = 'closed' WHERE scope = 'g' AND chat = ? AND status = 'open'", id),
    q("UPDATE calls SET ended = ? WHERE scope = 'g' AND chat = ? AND ended IS NULL", now(), id),
    q("DELETE FROM group_messages WHERE grp = ?", id),
    q("DELETE FROM group_members WHERE grp = ?", id),
    q("DELETE FROM party_invites WHERE party = ?", id),
    q("DELETE FROM party_kicks WHERE party = ?", id),
    q("DELETE FROM party_votes WHERE poll IN (SELECT id FROM party_polls WHERE party = ?)", id),
    q("DELETE FROM party_polls WHERE party = ?", id),
    q("DELETE FROM parties WHERE id = ?", id),
    q("DELETE FROM groups WHERE id = ?", id),
  ]);
}

/** `user` leaves (or is removed from) party `p`: the longest-standing member leads next; the last one out ends it. */
async function partyRemove(env, p, user) {
  const q = (sql, ...a) => env.DB.prepare(sql).bind(...a);
  await env.DB.batch([
    q("DELETE FROM group_members WHERE grp = ? AND user = ?", p.id, user),
    q("DELETE FROM lobby_members WHERE user = ? AND lobby IN (SELECT id FROM lobbies WHERE scope = 'g' AND chat = ? AND status = 'open')", user, p.id),
    // a lobby the leaver opened closes, as when a host leaves a chat's lobby
    q("UPDATE lobbies SET status = 'closed' WHERE scope = 'g' AND chat = ? AND host = ? AND status = 'open'", p.id, user),
  ]);
  const next = await env.DB.prepare("SELECT user FROM group_members WHERE grp = ? ORDER BY joined, rowid LIMIT 1").bind(p.id).first();
  if (!next) return partyDelete(env, p.id);
  if (p.owner === user) await env.DB.prepare("UPDATE groups SET owner = ? WHERE id = ?").bind(next.user, p.id).run();
}

/** Puts `user` in party `id` if they are in no party and it has room; an error string otherwise. */
async function partyAdd(env, user, id) {
  const r = await env.DB.prepare(
    `INSERT INTO group_members (grp, user, joined) SELECT ?1, ?2, ?3
     WHERE (SELECT COUNT(*) FROM group_members WHERE grp = ?1) < ?4
       AND NOT EXISTS (SELECT 1 FROM group_members m JOIN groups g ON g.id = m.grp AND g.kind = 'party' WHERE m.user = ?2)`,
  ).bind(id, user, now(), PARTY_MAX).run();
  if (r.meta.changes) {
    await env.DB.prepare("DELETE FROM party_invites WHERE party = ? AND user = ?").bind(id, user).run();
    return null;
  }
  return (await partyOf(env, user)) ? "Leave your party first" : "This party is full";
}

/** What a member sees: who is in, who leads, who is talking, and the party's game lobby. */
async function partyView(env, u, p) {
  const t = now();
  const ms = await env.DB.prepare(
    `SELECT us.id, us.name, us.seen, us.status, us.away, us.playing,
       CASE WHEN us.id = ?2 OR EXISTS (SELECT 1 FROM friends f WHERE f.accepted = 1 AND ((f.a = ?2 AND f.b = us.id) OR (f.b = ?2 AND f.a = us.id))) THEN us.avatar END AS avatar,
       EXISTS (SELECT 1 FROM friends f WHERE f.accepted = 1 AND ((f.a = ?2 AND f.b = us.id) OR (f.b = ?2 AND f.a = us.id))) AS friend
     FROM group_members m JOIN users us ON us.id = m.user WHERE m.grp = ?1 ORDER BY m.joined, m.rowid`,
  ).bind(p.id, u.id).all();
  const call = await env.DB.prepare(
    "SELECT c.id FROM calls c WHERE c.scope = 'g' AND c.chat = ? AND c.ended IS NULL AND EXISTS (SELECT 1 FROM call_members m WHERE m.call = c.id AND m.seen > ?) ORDER BY c.created DESC LIMIT 1",
  ).bind(p.id, t - CALL_STALE).first();
  const voice = call
    ? (await env.DB.prepare("SELECT user, muted, deafened, speaking FROM call_members WHERE call = ? AND seen > ?").bind(call.id, t - CALL_STALE).all()).results
    : [];
  // the poll first: settling it may open the party's lobby
  const poll = await partyPoll(env, p, u.id);
  const lobby = await env.DB.prepare("SELECT id FROM lobbies WHERE scope = 'g' AND chat = ? AND created > ? ORDER BY created DESC, rowid DESC LIMIT 1").bind(p.id, t - 6 * 3600).first();
  return {
    id: p.id,
    code: p.code,
    privacy: p.privacy,
    leader: p.owner,
    you: u.id,
    you_leader: p.owner === u.id,
    max: PARTY_MAX,
    members: ms.results.map((r) => {
      const on = r.id === u.id || (r.status !== "invisible" && t - r.seen < ONLINE);
      const v = voice.find((x) => x.user === r.id);
      return {
        id: r.id,
        name: r.name,
        avatar: r.avatar ?? null,
        friend: !!r.friend,
        leader: r.id === p.owner,
        online: on,
        status: on ? (r.status === "online" && r.away ? "idle" : r.status === "invisible" ? "online" : r.status ?? "online") : "offline",
        playing: on ? r.playing : null,
        voice: v ? { muted: !!v.muted, deafened: !!v.deafened, speaking: !!v.speaking && !v.muted } : null,
      };
    }),
    call: call ? { id: call.id, members: voice.length } : null,
    lobby: lobby?.id ?? null,
    poll,
    mc: await partyMc(env, p),
  };
}

/** The party's Minecraft profile (a share of the leader's, or of whoever set it) and the server to join. */
async function partyMc(env, p) {
  if (!p.mc_share && !p.mc_server) return null;
  const r = p.mc_share
    ? await env.DB.prepare("SELECT s.*, u.name AS owner_name FROM mc_shares s JOIN users u ON u.id = s.owner WHERE s.id = ?").bind(p.mc_share).first()
    : null;
  if (!r && !p.mc_server) return null;
  return { share: r ? shareCard(r) : null, server: p.mc_server ?? null };
}

async function partyInvites(env, user) {
  const r = await env.DB.prepare(
    `SELECT i.party, i.created, s.id AS from_id, s.name AS from_name, (SELECT COUNT(*) FROM group_members m WHERE m.grp = i.party) AS members
     FROM party_invites i JOIN users s ON s.id = i.sender WHERE i.user = ? AND i.created > ? ORDER BY i.created DESC`,
  ).bind(user, now() - PARTY_INVITE_TTL).all();
  return r.results.map((x) => ({ party: x.party, from: { id: x.from_id, name: x.from_name }, members: x.members, created: x.created }));
}

/** A whole number below `n`, from the platform's random source. */
function pickIndex(n) {
  return crypto.getRandomValues(new Uint32Array(1))[0] % n;
}

/**
 * Games the party's sharers have: one row per game key with its most used name, who has it, and whether
 * everyone in the party has it. Only people who opted in count; the others are listed as not sharing.
 */
async function partyGames(env, p) {
  const ms = (await env.DB.prepare("SELECT us.id, us.name, us.share_games FROM group_members m JOIN users us ON us.id = m.user WHERE m.grp = ? ORDER BY m.joined, m.rowid").bind(p.id).all()).results;
  const rows = (
    await env.DB.prepare("SELECT g.user, g.key, g.name, g.mp FROM user_games g JOIN group_members m ON m.user = g.user AND m.grp = ? JOIN users us ON us.id = g.user AND us.share_games = 1").bind(p.id).all()
  ).results;
  const by = new Map();
  for (const r of rows) {
    const g = by.get(r.key) ?? { key: r.key, names: new Map(), who: [], mp: null };
    g.names.set(r.name, (g.names.get(r.name) ?? 0) + 1);
    g.who.push(r.user);
    // one copy known to be multiplayer is enough; "single player" only when no copy says otherwise
    if (r.mp === 1) g.mp = true;
    else if (r.mp === 0 && g.mp === null) g.mp = false;
    by.set(r.key, g);
  }
  const names = new Map(ms.map((m) => [m.id, m.name]));
  const games = [...by.values()]
    .map((g) => ({
      key: g.key,
      name: [...g.names.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0],
      count: g.who.length,
      who: g.who.map((id) => names.get(id) ?? "?"),
      everyone: g.who.length === ms.length,
      mp: g.mp,
    }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  return { members: ms.length, sharing: ms.filter((m) => m.share_games).map((m) => m.name), not_sharing: ms.filter((m) => !m.share_games).map((m) => m.name), games };
}

/**
 * The party's latest poll as a member sees it. A vote past its end is counted the first time anyone
 * looks: the most votes win, a tie (or no votes) is settled at random, and the winner gets a game lobby
 * opened by the leader, so the ready buttons can start it for everyone.
 */
async function partyPoll(env, p, uid) {
  let poll = await env.DB.prepare("SELECT * FROM party_polls WHERE party = ? ORDER BY created DESC LIMIT 1").bind(p.id).first();
  if (!poll) return null;
  const t = now();
  const options = JSON.parse(poll.options);
  const votes = (await env.DB.prepare("SELECT user, option FROM party_votes WHERE poll = ?").bind(poll.id).all()).results;
  if (poll.status === "open" && t >= poll.ends) {
    let winner = poll.winner;
    let tie = 0;
    if (poll.kind === "vote") {
      const n = new Map(options.map((o) => [o.key, 0]));
      for (const v of votes) if (n.has(v.option)) n.set(v.option, n.get(v.option) + 1);
      const top = Math.max(...n.values());
      const best = [...n.entries()].filter(([, c]) => c === top).map(([k]) => k);
      tie = best.length > 1 ? 1 : 0;
      winner = best[pickIndex(best.length)];
    }
    // only the first look settles it, so two members can't open two lobbies
    const won = await env.DB.prepare("UPDATE party_polls SET status = 'done', winner = ?, tie = ? WHERE id = ? AND status = 'open'").bind(winner, tie, poll.id).run();
    if (won.meta.changes) {
      const name = options.find((o) => o.key === winner)?.name;
      const leader = (await env.DB.prepare("SELECT owner FROM groups WHERE id = ?").bind(p.id).first())?.owner;
      if (name && leader) {
        const id = rand(8);
        await env.DB.batch([
          env.DB.prepare("UPDATE lobbies SET status = 'closed' WHERE scope = 'g' AND chat = ? AND status = 'open'").bind(p.id),
          env.DB.prepare("INSERT INTO lobbies (id, host, game, scope, chat, created) VALUES (?, ?, ?, 'g', ?, ?)").bind(id, leader, name, p.id, t),
          env.DB.prepare("INSERT INTO lobby_members (lobby, user, joined) VALUES (?, ?, ?)").bind(id, leader, t),
          env.DB.prepare("INSERT INTO group_messages (grp, sender, kind, body, created) VALUES (?, ?, 'lobby', ?, ?)").bind(p.id, leader, id, t),
          env.DB.prepare("UPDATE party_polls SET lobby = ? WHERE id = ?").bind(id, poll.id),
        ]);
      }
    }
    poll = await env.DB.prepare("SELECT * FROM party_polls WHERE id = ?").bind(poll.id).first();
  }
  const count = (k) => votes.filter((v) => v.option === k).length;
  const done = poll.status === "done";
  return {
    id: poll.id,
    kind: poll.kind,
    status: poll.status,
    // a wheel's result is known from the start, but nobody sees it before the wheel stops
    winner: done ? poll.winner : null,
    land: poll.kind === "wheel" ? poll.winner : null,
    tie: !!poll.tie,
    ends: poll.ends,
    left: Math.max(0, poll.ends - t),
    lobby: poll.lobby,
    voted: votes.length,
    options: options.map((o) => ({ key: o.key, name: o.name, votes: poll.kind === "vote" ? count(o.key) : 0, mine: votes.some((v) => v.user === uid && v.option === o.key) })),
  };
}

async function newPartyCode(env) {
  for (let i = 0; i < 5; i++) {
    const c = friendCode();
    if (!(await env.DB.prepare("SELECT 1 FROM parties WHERE code = ?").bind(c).first())) return c;
  }
  throw new Error("no free party code");
}

async function body(req) {
  try {
    return await req.json();
  } catch {
    return {};
  }
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const path = url.pathname;
    const method = req.method;

    if (method === "POST" && path.startsWith("/auth/")) {
      return emailAuth(req, env, path.slice(6));
    }
    if (method === "POST" && path === "/register") {
      const { name } = await body(req);
      if (!validName(name)) return fail("Name: 3–20 letters, digits or _");
      if (await env.DB.prepare("SELECT 1 FROM users WHERE name_key = ?").bind(name.toLowerCase()).first()) return fail("That name is taken", 409);
      const id = rand(8);
      const token = rand(32);
      const code = friendCode();
      await env.DB.prepare("INSERT INTO users (id, name, name_key, code, token_hash, created, seen) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .bind(id, name, name.toLowerCase(), code, await sha256(token), now(), now())
        .run();
      return json({ id, token, name, code });
    }

    const u = await me(req, env);
    if (!u) return fail("Not signed in", 401);
    // a reply must point at a message of the same chat, or it is dropped
    const replyIn = async (scope, a, b, id) => {
      if (!Number.isInteger(id)) return null;
      const q = scope === "d" ? env.DB.prepare("SELECT id FROM messages WHERE id = ? AND a = ? AND b = ?").bind(id, a, b) : env.DB.prepare("SELECT id FROM group_messages WHERE id = ? AND grp = ?").bind(id, a);
      return (await q.first())?.id ?? null;
    };

    if (method === "GET" && path === "/me")
      return json({
        id: u.id,
        linked: !!u.email_key,
        name: u.name,
        code: u.code,
        avatar: u.avatar,
        avatar_blocked: !!u.avatar_blocked,
        avatar_strikes: u.avatar_strikes ?? 0,
        status: u.status ?? "online",
        custom_status: u.custom_status ?? null,
        share_game: u.share_game !== 0,
        share_server: u.share_server !== 0,
        bio: u.bio ?? null,
        banner: u.banner ?? null,
      });

    // my status and what friends may see; only the fields sent change
    if (method === "POST" && path === "/presence") {
      const b = await body(req);
      const next = {
        status: b.status ?? u.status ?? "online",
        custom: b.custom_status === undefined ? u.custom_status ?? null : b.custom_status,
        game: b.share_game === undefined ? u.share_game !== 0 : b.share_game,
        server: b.share_server === undefined ? u.share_server !== 0 : b.share_server,
        bio: b.bio === undefined ? u.bio ?? null : b.bio,
        banner: b.banner === undefined ? u.banner ?? null : b.banner || null,
      };
      if (!STATUSES.includes(next.status)) return fail("Unknown status");
      if (next.custom !== null && (typeof next.custom !== "string" || next.custom.length > MAX_CUSTOM)) return fail(`A status can be up to ${MAX_CUSTOM} characters`);
      if (typeof next.game !== "boolean" || typeof next.server !== "boolean") return fail("Invalid setting");
      if (next.bio !== null && (typeof next.bio !== "string" || next.bio.length > MAX_BIO)) return fail(`A bio can be up to ${MAX_BIO} characters`);
      if (next.banner !== null && !BANNERS.includes(next.banner)) return fail("Unknown banner");
      const custom = next.custom?.trim() || null;
      // hidden now means hidden now: drop what friends could still see
      await env.DB.prepare(
        "UPDATE users SET status = ?, custom_status = ?, share_game = ?, share_server = ?, bio = ?, banner = ?, playing = CASE WHEN ? THEN playing ELSE NULL END, hosting = CASE WHEN ? THEN hosting ELSE NULL END WHERE id = ?",
      )
        .bind(next.status, custom, next.game ? 1 : 0, next.server ? 1 : 0, next.bio?.trim() || null, next.banner, next.game ? 1 : 0, next.server ? 1 : 0, u.id)
        .run();
      return json({ ok: true });
    }

    // my picture: checked on the PC before it comes; here only its size and real type
    if (path === "/avatar" && method === "PUT") {
      if (u.avatar_blocked) return fail("Your pictures were removed after reports three times; you can't set a new one", 403);
      const b = new Uint8Array(await req.arrayBuffer());
      if (b.length > MAX_AVATAR) return fail("The picture is too big", 413);
      const type = imageType(b);
      if (!type) return fail("Use a PNG, JPEG or WebP picture");
      await env.CLIPS.put(`avatars/${u.id}`, b, { httpMetadata: { contentType: type } });
      const version = rand(4);
      await env.DB.prepare("UPDATE users SET avatar = ? WHERE id = ?").bind(version, u.id).run();
      return json({ avatar: version });
    }
    if (path === "/avatar" && method === "DELETE") {
      await env.CLIPS.delete(`avatars/${u.id}`);
      await env.DB.prepare("UPDATE users SET avatar = NULL WHERE id = ?").bind(u.id).run();
      return json({ ok: true });
    }
    // delete my account: everything kept about me goes, now
    if (path === "/me" && method === "DELETE") {
      const mine = await env.DB.prepare("SELECT id FROM clips WHERE owner = ?").bind(u.id).all();
      for (const { id } of mine.results) await env.CLIPS.delete(id);
      await env.CLIPS.delete(`avatars/${u.id}`);
      // out of the party first, so it gets a new leader or ends
      const party = await partyOf(env, u.id);
      if (party) await partyRemove(env, party, u.id);
      const q = (sql, ...a) => env.DB.prepare(sql).bind(...a);
      await env.DB.batch([
        q("DELETE FROM party_invites WHERE user = ? OR sender = ?", u.id, u.id),
        q("DELETE FROM user_games WHERE user = ?", u.id),
        q("DELETE FROM mc_shares WHERE owner = ?", u.id),
        q("DELETE FROM party_votes WHERE user = ?", u.id),
        q("DELETE FROM party_kicks WHERE user = ?", u.id),
        q("DELETE FROM shares WHERE recipient = ? OR clip IN (SELECT id FROM clips WHERE owner = ?)", u.id, u.id),
        q("DELETE FROM clips WHERE owner = ?", u.id),
        q("DELETE FROM messages WHERE a = ? OR b = ?", u.id, u.id),
        q("DELETE FROM group_messages WHERE sender = ?", u.id),
        q("DELETE FROM group_members WHERE user = ?", u.id),
        q("DELETE FROM groups WHERE id NOT IN (SELECT grp FROM group_members)"),
        q("DELETE FROM reactions WHERE user = ?", u.id),
        q("DELETE FROM typing WHERE user = ?", u.id),
        q("DELETE FROM playtime WHERE user = ?", u.id),
        q("DELETE FROM chess WHERE white = ? OR black = ?", u.id, u.id),
        q("DELETE FROM lobby_members WHERE user = ? OR lobby IN (SELECT id FROM lobbies WHERE host = ?)", u.id, u.id),
        q("DELETE FROM lobbies WHERE host = ?", u.id),
        q("DELETE FROM call_signals WHERE sender = ? OR recipient = ?", u.id, u.id),
        q("DELETE FROM call_members WHERE user = ?", u.id),
        q("UPDATE calls SET ended = ? WHERE host = ? AND ended IS NULL", now(), u.id),
        q("DELETE FROM reports WHERE reporter = ? OR target = ?", u.id, u.id),
        q("DELETE FROM friends WHERE a = ? OR b = ?", u.id, u.id),
        q("DELETE FROM email_codes WHERE email_key = ?", u.email_key),
        q("DELETE FROM users WHERE id = ?", u.id),
      ]);
      return json({ ok: true });
    }
    const av = /^\/avatar\/([0-9a-f]{16})$/.exec(path);
    if (av && method === "GET") {
      // friends only: a picture is never public
      if (av[1] !== u.id && !(await areFriends(env, u.id, av[1]))) return fail("Not found", 404);
      const hidden = await env.DB.prepare("SELECT 1 FROM reports r JOIN users t ON t.id = r.target AND t.avatar = r.version WHERE r.reporter = ? AND r.target = ?").bind(u.id, av[1]).first();
      if (hidden) return fail("Not found", 404);
      const obj = await env.CLIPS.get(`avatars/${av[1]}`);
      if (!obj) return fail("Not found", 404);
      return new Response(obj.body, { headers: { "content-type": obj.httpMetadata?.contentType ?? "image/webp", "cache-control": "private, max-age=86400" } });
    }
    // a friend's picture is reported: the reporter stops seeing it at once; it comes down for everyone
    // only on reports from REPORTS_TO_REMOVE friends who are not new (account and friendship old enough)
    if (path === "/report" && method === "POST") {
      const { id } = await body(req);
      const target = String(id);
      if (!(await areFriends(env, u.id, target))) return fail("Unknown player", 404);
      const t = await env.DB.prepare("SELECT avatar, avatar_strikes FROM users WHERE id = ?").bind(target).first();
      if (!t?.avatar) return json({ ok: true });
      await env.DB.prepare("INSERT OR IGNORE INTO reports (reporter, target, version, created) VALUES (?, ?, ?, ?)").bind(u.id, target, t.avatar, now()).run();
      const minAccount = Number(env.MIN_ACCOUNT_AGE ?? 3 * DAY);
      const minFriend = Number(env.MIN_FRIEND_AGE ?? DAY);
      const n = await env.DB.prepare(
        `SELECT COUNT(*) AS n FROM reports r JOIN users ru ON ru.id = r.reporter
         JOIN friends f ON f.a = MIN(r.reporter, r.target) AND f.b = MAX(r.reporter, r.target) AND f.accepted = 1
         WHERE r.target = ? AND r.version = ? AND ru.created <= ? AND f.created <= ?`,
      )
        .bind(target, t.avatar, now() - minAccount, now() - minFriend)
        .first();
      if (n.n >= REPORTS_TO_REMOVE) {
        await env.CLIPS.delete(`avatars/${target}`);
        const strikes = t.avatar_strikes + 1;
        await env.DB.prepare("UPDATE users SET avatar = NULL, avatar_strikes = ?, avatar_blocked = ? WHERE id = ?").bind(strikes, strikes >= STRIKES_TO_BLOCK ? 1 : 0, target).run();
      }
      return json({ ok: true });
    }

    // heartbeat: online, what is being played, and how many shared clips are new
    if (method === "POST" && path === "/heartbeat") {
      const { playing, hosting, since, away } = await body(req);
      // a game or server friends may not see isn't kept at all
      const p = typeof playing === "string" && u.share_game !== 0 ? playing.slice(0, 80) : null;
      const host = u.share_server !== 0 ? invite(hosting) : null;
      // play time: what was being played since the last heartbeat (at most a minute of it); not while invisible
      if (p && u.playing === p && u.status !== "invisible") {
        const dt = Math.min(60, Math.max(0, now() - u.seen));
        if (dt) await env.DB.prepare("INSERT INTO playtime (user, game, week, seconds) VALUES (?, ?, ?, ?) ON CONFLICT (user, game, week) DO UPDATE SET seconds = seconds + excluded.seconds").bind(u.id, p, weekOf(now()), dt).run();
      }
      await env.DB.prepare("UPDATE users SET seen = ?, playing = ?, hosting = ?, away = ? WHERE id = ?").bind(now(), p, host, away === true ? 1 : 0, u.id).run();
      const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM shares s JOIN clips c ON c.id = s.clip WHERE s.recipient = ? AND s.seen = 0 AND c.uploaded = 1").bind(u.id).first();
      const r = await env.DB.prepare("SELECT COUNT(*) AS n FROM friends WHERE (a = ? OR b = ?) AND accepted = 0 AND requester != ?").bind(u.id, u.id, u.id).first();
      const m = await env.DB.prepare("SELECT COUNT(*) AS n FROM messages WHERE (a = ?1 OR b = ?1) AND sender != ?1 AND read = 0").bind(u.id).first();
      const g = await env.DB.prepare("SELECT COUNT(*) AS n FROM group_messages gm JOIN group_members mm ON mm.grp = gm.grp AND mm.user = ?1 WHERE gm.sender != ?1 AND gm.id > mm.last_read").bind(u.id).first();
      // the newest unread messages since `since` (unix seconds), for notifications
      const t0 = Number(since) || now() - 120;
      const dm = await env.DB.prepare(
        `SELECT m.kind, m.body, m.created, u.name AS sender, m.sender AS chat, NULL AS grp, NULL AS grp_name FROM messages m JOIN users u ON u.id = m.sender
         WHERE (m.a = ?1 OR m.b = ?1) AND m.sender != ?1 AND m.read = 0 AND m.created > ?2 ORDER BY m.id DESC LIMIT 3`,
      ).bind(u.id, t0).all();
      const gm = await env.DB.prepare(
        `SELECT x.kind, x.body, x.created, u.name AS sender, x.grp AS chat, x.grp AS grp, g.name AS grp_name FROM group_messages x
         JOIN group_members mm ON mm.grp = x.grp AND mm.user = ?1 JOIN users u ON u.id = x.sender JOIN groups g ON g.id = x.grp
         WHERE x.sender != ?1 AND x.id > mm.last_read AND x.created > ?2 ORDER BY x.id DESC LIMIT 3`,
      ).bind(u.id, t0).all();
      const latest = [...dm.results, ...gm.results].sort((x, y) => y.created - x.created).slice(0, 3);
      const pi = await env.DB.prepare("SELECT COUNT(*) AS n FROM party_invites WHERE user = ? AND created > ?").bind(u.id, now() - PARTY_INVITE_TTL).first();
      return json({ new_clips: n.n, requests: r.n, party_invites: pi.n, unread: m.n + g.n, dnd: u.status === "dnd", latest, ringing: u.status === "dnd" ? [] : await ringing(env, u.id) });
    }

    if (method === "GET" && path === "/friends") {
      const rows = await env.DB.prepare(
        `SELECT f.accepted, f.requester, u.id, u.name, u.seen, u.playing, u.hosting, u.status, u.custom_status, u.away,
           CASE WHEN EXISTS (SELECT 1 FROM reports r WHERE r.reporter = ?1 AND r.target = u.id AND r.version = u.avatar) THEN NULL ELSE u.avatar END AS avatar
         FROM friends f
         JOIN users u ON u.id = CASE WHEN f.a = ?1 THEN f.b ELSE f.a END
         WHERE f.a = ?1 OR f.b = ?1 ORDER BY u.name_key`,
      )
        .bind(u.id)
        .all();
      const t = now();
      const out = { friends: [], incoming: [], outgoing: [] };
      for (const r of rows.results) {
        const p = { id: r.id, name: r.name, avatar: r.accepted ? r.avatar : null };
        // invisible looks offline, down to the last-seen time
        const hidden = r.status === "invisible";
        const on = !hidden && t - r.seen < ONLINE;
        if (r.accepted)
          out.friends.push({
            ...p,
            online: on,
            // away from the PC shows as idle, unless a status was picked
            status: on ? (r.status === "online" && r.away ? "idle" : r.status ?? "online") : "offline",
            custom_status: on ? r.custom_status : null,
            playing: on ? r.playing : null,
            hosting: on && r.hosting ? JSON.parse(r.hosting) : null,
            seen: hidden ? null : r.seen,
          });
        else (r.requester === u.id ? out.outgoing : out.incoming).push(p);
      }
      return json(out);
    }

    // a request by friend code or by exact name; asking someone who asked you accepts
    if (method === "POST" && path === "/friends/request") {
      const { who } = await body(req);
      if (typeof who !== "string" || who.length > 20) return fail("Unknown player");
      const them = await env.DB.prepare("SELECT id FROM users WHERE code = ? OR name_key = ?").bind(who.trim().toUpperCase(), who.trim().toLowerCase()).first();
      if (!them || them.id === u.id) return fail("Unknown player", 404);
      const [a, b] = pair(u.id, them.id);
      const row = await env.DB.prepare("SELECT * FROM friends WHERE a = ? AND b = ?").bind(a, b).first();
      if (!row) await env.DB.prepare("INSERT INTO friends (a, b, requester, created) VALUES (?, ?, ?, ?)").bind(a, b, u.id, now()).run();
      else if (!row.accepted && row.requester !== u.id) await env.DB.prepare("UPDATE friends SET accepted = 1 WHERE a = ? AND b = ?").bind(a, b).run();
      return json({ ok: true });
    }

    if (method === "POST" && path === "/friends/accept") {
      const { id } = await body(req);
      const [a, b] = pair(u.id, String(id));
      await env.DB.prepare("UPDATE friends SET accepted = 1 WHERE a = ? AND b = ? AND requester != ?").bind(a, b, u.id).run();
      return json({ ok: true });
    }

    // decline, cancel or unfriend
    if (method === "POST" && path === "/friends/remove") {
      const { id } = await body(req);
      const [a, b] = pair(u.id, String(id));
      await env.DB.prepare("DELETE FROM friends WHERE a = ? AND b = ?").bind(a, b).run();
      return json({ ok: true });
    }

    // a clip: first its record and recipients, then the bytes with PUT /clips/<id>
    if (method === "POST" && path === "/clips") {
      const req_ = await body(req);
      const { name, size, group } = req_;
      let { to } = req_;
      if (typeof name !== "string" || !name.trim() || name.length > 120) return fail("Invalid clip name");
      if (!Number.isInteger(size) || size <= 0 || size > MAX_CLIP) return fail("The clip is too big to share", 413);
      if (group) {
        if (!(await member(env, String(group), u.id))) return fail("You're not in that group", 403);
        to = (await env.DB.prepare("SELECT user FROM group_members WHERE grp = ? AND user != ?").bind(String(group), u.id).all()).results.map((r) => r.user);
        if (!to.length) return fail("Nobody else is in that group");
      } else {
        if (!Array.isArray(to) || !to.length || to.length > 50) return fail("Pick who gets it");
        for (const f of to) if (!(await areFriends(env, u.id, String(f)))) return fail("You can only share with friends", 403);
      }
      const used = await env.DB.prepare("SELECT COALESCE(SUM(size), 0) AS s FROM clips WHERE owner = ?").bind(u.id).first();
      if (used.s + size > QUOTA) return fail("Your shared clips are full (1 GB); they free up after 7 days", 413);
      const id = rand(12);
      const batch = [env.DB.prepare("INSERT INTO clips (id, owner, name, size, created) VALUES (?, ?, ?, ?, ?)").bind(id, u.id, name.trim(), size, now())];
      for (const f of to) {
        batch.push(env.DB.prepare("INSERT OR IGNORE INTO shares (clip, recipient) VALUES (?, ?)").bind(id, String(f)));
        if (group) continue;
        const [a, b] = pair(u.id, String(f));
        batch.push(env.DB.prepare("INSERT INTO messages (a, b, sender, kind, body, created) VALUES (?, ?, ?, 'clip', ?, ?)").bind(a, b, u.id, id, now()));
      }
      if (group) batch.push(env.DB.prepare("INSERT INTO group_messages (grp, sender, kind, body, created) VALUES (?, ?, 'clip', ?, ?)").bind(String(group), u.id, id, now()));
      await env.DB.batch(batch);
      return json({ id });
    }

    const m = /^\/clips\/([0-9a-f]{24})$/.exec(path);
    if (m) {
      const clip = await env.DB.prepare("SELECT * FROM clips WHERE id = ?").bind(m[1]).first();
      if (!clip) return fail("This clip is gone", 404);
      if (method === "PUT") {
        if (clip.owner !== u.id || clip.uploaded) return fail("Not yours", 403);
        const len = Number(req.headers.get("content-length"));
        if (len !== clip.size) return fail("Size does not match", 400);
        await env.CLIPS.put(clip.id, req.body, { httpMetadata: { contentType: "video/mp4" } });
        await env.DB.prepare("UPDATE clips SET uploaded = 1 WHERE id = ?").bind(clip.id).run();
        return json({ ok: true });
      }
      const mine = clip.owner === u.id;
      const share = await env.DB.prepare("SELECT 1 FROM shares WHERE clip = ? AND recipient = ?").bind(clip.id, u.id).first();
      if (!mine && !share) return fail("This clip is gone", 404);
      if (method === "GET") {
        const obj = await env.CLIPS.get(clip.id);
        if (!obj) return fail("This clip is gone", 404);
        if (share) await env.DB.prepare("UPDATE shares SET seen = 1 WHERE clip = ? AND recipient = ?").bind(clip.id, u.id).run();
        return new Response(obj.body, { headers: { "content-type": "video/mp4", "content-length": String(clip.size) } });
      }
      if (method === "DELETE") {
        // the sender deletes it for everyone; a recipient only from their list
        if (mine) {
          await env.CLIPS.delete(clip.id);
          await env.DB.batch([env.DB.prepare("DELETE FROM shares WHERE clip = ?").bind(clip.id), env.DB.prepare("DELETE FROM clips WHERE id = ?").bind(clip.id)]);
        } else await env.DB.prepare("DELETE FROM shares WHERE clip = ? AND recipient = ?").bind(clip.id, u.id).run();
        return json({ ok: true });
      }
    }

    // conversations: each friend with the last message and how many are unread
    if (method === "GET" && path === "/chats") {
      const rows = await env.DB.prepare(
        `SELECT CASE WHEN m.a = ?1 THEN m.b ELSE m.a END AS friend, m.sender, m.kind, m.body, m.created,
           (SELECT COUNT(*) FROM messages x WHERE x.a = m.a AND x.b = m.b AND x.sender != ?1 AND x.read = 0) AS unread
         FROM messages m WHERE m.id IN (SELECT MAX(id) FROM messages WHERE a = ?1 OR b = ?1 GROUP BY a, b) ORDER BY m.id DESC`,
      )
        .bind(u.id)
        .all();
      return json(rows.results.map((r) => ({ ...r, mine: r.sender === u.id })));
    }

    const chat = /^\/messages\/([0-9a-f]{16})$/.exec(path);
    if (chat) {
      const friend = chat[1];
      if (!(await areFriends(env, u.id, friend))) return fail("You can only message friends", 403);
      const [a, b] = pair(u.id, friend);
      if (method === "POST") {
        const mb = messageBody(await body(req));
        if (typeof mb === "string") return fail(mb);
        if (mb[0] === "mcsync" && !(await env.DB.prepare("SELECT 1 FROM mc_shares WHERE id = ? AND owner = ?").bind(mb[1], u.id).first())) return fail("Unknown profile", 404);
        const reply = await replyIn("d", a, b, mb[2]);
        const r = await env.DB.prepare("INSERT INTO messages (a, b, sender, kind, body, created, reply_to) VALUES (?, ?, ?, ?, ?, ?, ?)").bind(a, b, u.id, mb[0], mb[1], now(), reply).run();
        return json({ id: r.meta.last_row_id });
      }
      if (method === "GET") {
        const after = Number(url.searchParams.get("after") ?? 0) || 0;
        const rows = await env.DB.prepare(
          `SELECT m.id, m.sender, m.kind, m.body, m.created, m.read, m.edited, m.pinned, m.reply_to, rm.kind AS reply_kind, rm.body AS reply_body, ru.name AS reply_name,
             c.name AS clip_name, c.size AS clip_size, c.uploaded AS clip_ready, c.created AS clip_created
           FROM messages m LEFT JOIN clips c ON m.kind = 'clip' AND c.id = m.body
           LEFT JOIN messages rm ON rm.id = m.reply_to AND rm.a = m.a AND rm.b = m.b LEFT JOIN users ru ON ru.id = rm.sender
           WHERE m.a = ? AND m.b = ? AND m.id > ? ORDER BY m.id DESC LIMIT 100`,
        )
          .bind(a, b, after)
          .all();
        // reading the chat marks the friend's messages read
        await env.DB.prepare("UPDATE messages SET read = 1 WHERE a = ? AND b = ? AND sender != ? AND read = 0").bind(a, b, u.id).run();
        return json(
          rows.results.reverse().map((r) => ({
            id: r.id,
            mine: r.sender === u.id,
            kind: r.kind,
            text: r.kind === "text" ? r.body : null,
            invite: r.kind === "invite" ? JSON.parse(r.body) : null,
            mcsync: r.kind === "mcsync" ? r.body : null,
            chess: r.kind === "chess" ? r.body : null,
            lobby: r.kind === "lobby" ? r.body : null,
            clip: r.kind === "clip" ? { id: r.body, name: r.clip_name, size: r.clip_size, ready: !!r.clip_ready && r.clip_created > now() - KEEP } : null,
            created: r.created,
            read: !!r.read,
            ...extras(r),
          })),
        );
      }
    }

    // ---- reactions and typing: for a DM, chat is the friend's id; for a group, the group's ----
    const chatOk = async (scope, chat) => (scope === "d" ? areFriends(env, u.id, chat) : scope === "g" ? member(env, chat, u.id) : false);
    // a message of that chat: its table and the WHERE that pins it there
    const where = (scope, chat) => (scope === "d" ? ["messages", "a = ? AND b = ?", pair(u.id, chat)] : ["group_messages", "grp = ?", [chat]]);

    // edit or delete my own message; pin or unpin any message in the chat
    if (path === "/message" && (method === "PATCH" || method === "DELETE" || method === "POST")) {
      const { scope, chat, msg, text } = await body(req);
      if (!Number.isInteger(msg) || !(await chatOk(scope, String(chat)))) return fail("Unknown message");
      const [table, w, args] = where(scope, String(chat));
      const m = await env.DB.prepare(`SELECT sender, kind, pinned FROM ${table} WHERE id = ? AND ${w}`).bind(msg, ...args).first();
      if (!m) return fail("Unknown message", 404);
      if (method === "POST") {
        await env.DB.prepare(`UPDATE ${table} SET pinned = ? WHERE id = ?`).bind(m.pinned ? 0 : 1, msg).run();
        return json({ pinned: !m.pinned });
      }
      if (m.sender !== u.id) return fail("That's not your message", 403);
      if (method === "DELETE") {
        await env.DB.batch([env.DB.prepare(`DELETE FROM ${table} WHERE id = ?`).bind(msg), env.DB.prepare("DELETE FROM reactions WHERE scope = ? AND msg = ?").bind(scope, msg)]);
        return json({ ok: true });
      }
      if (m.kind !== "text") return fail("Only text can be edited");
      const mb = messageBody({ text });
      if (typeof mb === "string") return fail(mb);
      await env.DB.prepare(`UPDATE ${table} SET body = ?, edited = ? WHERE id = ?`).bind(mb[1], now(), msg).run();
      return json({ ok: true });
    }
    // search a chat's text messages: newest first, at most 50
    if (path === "/search" && method === "POST") {
      const { scope, chat, q } = await body(req);
      const query = typeof q === "string" ? q.trim() : "";
      if (query.length < 2 || query.length > 100) return fail("Type 2 to 100 letters");
      if (!(await chatOk(scope, String(chat)))) return fail("Unknown chat");
      const [table, w, args] = where(scope, String(chat));
      const like = `%${query.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      const rows = await env.DB.prepare(`SELECT id, sender, body, created FROM ${table} WHERE ${w} AND kind = 'text' AND body LIKE ? ESCAPE '\\' ORDER BY id DESC LIMIT 50`)
        .bind(...args, like)
        .all();
      return json(rows.results.map((r) => ({ id: r.id, sender: r.sender, text: r.body, created: r.created })));
    }
    if (path === "/react" && method === "POST") {
      const { scope, chat, msg, emoji } = await body(req);
      if (!isEmoji(emoji) || !Number.isInteger(msg) || !(await chatOk(scope, String(chat)))) return fail("Invalid reaction");
      // the message must be in that chat
      const inChat =
        scope === "d"
          ? await env.DB.prepare("SELECT 1 FROM messages WHERE id = ? AND a = ? AND b = ?").bind(msg, ...pair(u.id, String(chat))).first()
          : await env.DB.prepare("SELECT 1 FROM group_messages WHERE id = ? AND grp = ?").bind(msg, String(chat)).first();
      if (!inChat) return fail("Invalid reaction");
      const had = await env.DB.prepare("DELETE FROM reactions WHERE scope = ? AND msg = ? AND user = ? AND emoji = ?").bind(scope, msg, u.id, emoji).run();
      if (!had.meta.changes) await env.DB.prepare("INSERT INTO reactions (scope, msg, user, emoji, created) VALUES (?, ?, ?, ?, ?)").bind(scope, msg, u.id, emoji, now()).run();
      return json({ ok: true });
    }
    if (path === "/typing" && method === "POST") {
      const { scope, chat } = await body(req);
      if (!(await chatOk(scope, String(chat)))) return fail("Unknown chat");
      // stored as the chat the others read: in a DM, the friend's own key
      const key = scope === "d" ? `d:${chat}` : `g:${chat}`;
      await env.DB.prepare("INSERT INTO typing (user, chat, at) VALUES (?, ?, ?) ON CONFLICT (user, chat) DO UPDATE SET at = excluded.at").bind(u.id, key, now()).run();
      return json({ ok: true });
    }
    if (path === "/chat-state" && method === "GET") {
      const scope = url.searchParams.get("scope");
      const chat = String(url.searchParams.get("chat") ?? "");
      if (!(await chatOk(scope, chat))) return fail("Unknown chat");
      const recent =
        scope === "d"
          ? `SELECT id FROM messages WHERE a = ?2 AND b = ?3 ORDER BY id DESC LIMIT 200`
          : `SELECT id FROM group_messages WHERE grp = ?2 ORDER BY id DESC LIMIT 200`;
      const [a, b] = scope === "d" ? pair(u.id, chat) : [chat, chat];
      const rs = await env.DB.prepare(`SELECT r.msg, r.emoji, r.user, us.name FROM reactions r JOIN users us ON us.id = r.user WHERE r.scope = ?1 AND r.msg IN (${recent})`).bind(scope, a, b).all();
      const grouped = {};
      for (const r of rs.results) {
        const k = `${r.msg}|${r.emoji}`;
        grouped[k] ??= { msg: r.msg, emoji: r.emoji, count: 0, mine: false, names: [] };
        grouped[k].count++;
        grouped[k].names.push(r.name);
        if (r.user === u.id) grouped[k].mine = true;
      }
      const ty =
        scope === "d"
          ? await env.DB.prepare("SELECT us.name FROM typing t JOIN users us ON us.id = t.user WHERE t.user = ? AND t.chat = ? AND t.at > ?").bind(chat, `d:${u.id}`, now() - TYPING).all()
          : await env.DB.prepare("SELECT us.name FROM typing t JOIN users us ON us.id = t.user WHERE t.chat = ? AND t.user != ? AND t.at > ?").bind(`g:${chat}`, u.id, now() - TYPING).all();
      const call = await env.DB.prepare(
        `SELECT c.id, (SELECT COUNT(*) FROM call_members m WHERE m.call = c.id AND m.seen > ?3) AS n FROM calls c WHERE c.scope = ?1 AND c.chat = ?2 AND c.ended IS NULL ORDER BY c.created DESC LIMIT 1`,
      ).bind(scope, callChat(scope, u.id, chat), now() - CALL_STALE).first();
      return json({ reactions: Object.values(grouped), typing: ty.results.map((r) => r.name), call: call?.n ? { id: call.id, members: call.n } : null });
    }

    // ---- play time: this week's board among friends, and a friend's profile ----
    if (path === "/leaderboard" && method === "GET") {
      const rows = await env.DB.prepare(
        `SELECT us.id, us.name, us.avatar, SUM(p.seconds) AS seconds,
           (SELECT game FROM playtime q WHERE q.user = us.id AND q.week = ?2 ORDER BY q.seconds DESC LIMIT 1) AS top
         FROM users us JOIN playtime p ON p.user = us.id AND p.week = ?2
         WHERE us.id = ?1 OR us.id IN (SELECT CASE WHEN a = ?1 THEN b ELSE a END FROM friends WHERE (a = ?1 OR b = ?1) AND accepted = 1)
         GROUP BY us.id ORDER BY seconds DESC LIMIT 50`,
      ).bind(u.id, weekOf(now())).all();
      return json(rows.results.map((r) => ({ ...r, me: r.id === u.id })));
    }
    const prof = /^\/profile\/([0-9a-f]{16})$/.exec(path);
    if (prof && method === "GET") {
      const id = prof[1];
      if (id !== u.id && !(await areFriends(env, u.id, id))) return fail("Unknown player", 404);
      const p = await env.DB.prepare("SELECT id, name, avatar, created, bio, banner FROM users WHERE id = ?").bind(id).first();
      const week = await env.DB.prepare("SELECT game, seconds FROM playtime WHERE user = ? AND week = ? ORDER BY seconds DESC LIMIT 5").bind(id, weekOf(now())).all();
      const all = await env.DB.prepare("SELECT game, SUM(seconds) AS seconds FROM playtime WHERE user = ? GROUP BY game ORDER BY seconds DESC LIMIT 5").bind(id).all();
      const f = id === u.id ? null : await env.DB.prepare("SELECT created FROM friends WHERE a = ? AND b = ?").bind(...pair(u.id, id)).first();
      // badges come only from what the server already keeps
      const [nf, won] = await Promise.all([
        env.DB.prepare("SELECT COUNT(*) AS n FROM friends WHERE (a = ?1 OR b = ?1) AND accepted = 1").bind(id).first(),
        env.DB.prepare(
          "SELECT COUNT(*) AS n FROM chess WHERE status = 'over' AND ((white = ?1 AND json_extract(result, '$.winner') = 'w') OR (black = ?1 AND json_extract(result, '$.winner') = 'b'))",
        ).bind(id).first(),
      ]);
      // all-time totals over every game (the top-5 list above is cut)
      const tot = await env.DB.prepare("SELECT COALESCE(SUM(s), 0) AS secs, COALESCE(SUM(s >= ?2), 0) AS games FROM (SELECT SUM(seconds) AS s FROM playtime WHERE user = ?1 GROUP BY game)").bind(id, EXPLORER_MIN).first();
      // badge id -> [have, goal]
      const goals = { social: [nf.n, 5], chess: [won.n, 1], player: [tot.secs, 10 * 3600], explorer: [tot.games, 5], marathon: [tot.secs, 50 * 3600] };
      const earned = (k) => goals[k][0] >= goals[k][1];
      const badges = [p.created < EARLY_UNTIL && "early", ...["social", "chess", "player", "explorer", "marathon"].filter(earned)].filter(Boolean);
      // goal progress is for your own profile only
      const progress = id === u.id ? Object.entries(goals).filter(([k]) => !earned(k)).map(([k, [have, goal]]) => ({ id: k, have, goal })) : undefined;
      return json({ ...p, badges, progress, week: week.results, all_time: all.results, friends_since: f?.created ?? null });
    }

    // ---- SOV Party ----
    if (path === "/party" && method === "GET") {
      const p = await partyOf(env, u.id);
      return json({ party: p ? await partyView(env, u, p) : null, invites: await partyInvites(env, u.id) });
    }
    if (path === "/party" && method === "POST") {
      const { privacy = "friends" } = await body(req);
      if (!PARTY_PRIVACY.includes(privacy)) return fail("Unknown privacy");
      if (await partyOf(env, u.id)) return fail("Leave your party first", 409);
      const id = rand(8);
      await env.DB.batch([
        env.DB.prepare("INSERT INTO groups (id, name, owner, created, kind) VALUES (?, 'Party', ?, ?, 'party')").bind(id, u.id, now()),
        env.DB.prepare("INSERT INTO parties (id, code, privacy, created) VALUES (?, ?, ?, ?)").bind(id, await newPartyCode(env), privacy, now()),
      ]);
      const err = await partyAdd(env, u.id, id);
      if (err) {
        // someone else's request put me in a party in the meantime
        await partyDelete(env, id);
        return fail(err, 409);
      }
      return json({ party: await partyView(env, u, await partyOf(env, u.id)), invites: await partyInvites(env, u.id) });
    }
    // ---- Minecraft Sync: shared profiles (mods, packs, chosen settings) ----
    if (path === "/mc/shares" && method === "GET") {
      const r = await env.DB.prepare("SELECT s.*, u.name AS owner_name FROM mc_shares s JOIN users u ON u.id = s.owner WHERE s.owner = ? ORDER BY s.updated DESC").bind(u.id).all();
      return json(r.results.map(shareCard));
    }
    if (path === "/mc/shares" && method === "POST") {
      const text = await req.text();
      if (text.length > MC_SHARE_BYTES + 200) return fail("That profile is too big to share", 413);
      let b;
      try {
        b = JSON.parse(text);
      } catch {
        return fail("That profile doesn't look right");
      }
      const m = mcManifest(typeof b?.manifest === "string" ? b.manifest : JSON.stringify(b?.manifest ?? null));
      if (typeof m === "string") return fail(m);
      const t = now();
      const stored = JSON.stringify(m);
      // the same id again updates that share, if it's mine
      if (b.id !== undefined) {
        if (typeof b.id !== "string" || !/^[0-9a-f]{16}$/.test(b.id)) return fail("Unknown profile", 404);
        const r = await env.DB.prepare("UPDATE mc_shares SET name = ?, mc = ?, loader = ?, mods = ?, manifest = ?, updated = ? WHERE id = ? AND owner = ?")
          .bind(m.name.trim(), m.mc, m.loader, m.mods.length, stored, t, b.id, u.id)
          .run();
        if (!r.meta.changes) return fail("Unknown profile", 404);
        return json({ id: b.id });
      }
      const id = rand(8);
      await env.DB.batch([
        env.DB.prepare("INSERT INTO mc_shares (id, owner, name, mc, loader, mods, manifest, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").bind(id, u.id, m.name.trim(), m.mc, m.loader, m.mods.length, stored, t, t),
        env.DB.prepare(`DELETE FROM mc_shares WHERE owner = ?1 AND id NOT IN (SELECT id FROM mc_shares WHERE owner = ?1 ORDER BY updated DESC, rowid DESC LIMIT ${MC_SHARE_MAX})`).bind(u.id),
      ]);
      return json({ id });
    }
    const mcs = /^\/mc\/shares\/([0-9a-f]{16})$/.exec(path);
    if (mcs) {
      const r = await env.DB.prepare("SELECT s.*, u.name AS owner_name FROM mc_shares s JOIN users u ON u.id = s.owner WHERE s.id = ?").bind(mcs[1]).first();
      // someone who may not see it learns nothing, not even that it exists
      if (!r || !(await canSeeShare(env, u.id, r.owner))) return fail("Unknown profile", 404);
      if (method === "GET") return json({ ...shareCard(r), mine: r.owner === u.id, manifest: JSON.parse(r.manifest) });
      if (method === "DELETE") {
        if (r.owner !== u.id) return fail("Only its owner can delete that", 403);
        await env.DB.batch([
          env.DB.prepare("DELETE FROM mc_shares WHERE id = ?").bind(r.id),
          env.DB.prepare("UPDATE parties SET mc_share = NULL WHERE mc_share = ?").bind(r.id),
        ]);
        return json({ ok: true });
      }
    }
    if (path === "/party/mc" && method === "POST") {
      const p = await partyOf(env, u.id);
      if (!p) return fail("You're not in a party", 404);
      if (p.owner !== u.id) return fail("Only the party leader can do that", 403);
      const { share = null, server = null } = await body(req);
      if (share !== null && (typeof share !== "string" || !(await env.DB.prepare("SELECT 1 FROM mc_shares WHERE id = ? AND owner = ?").bind(share, u.id).first())))
        return fail("Unknown profile", 404);
      if (server !== null && (typeof server !== "string" || !SERVER_ADDRESS.test(server))) return fail("Invalid server address");
      await env.DB.prepare("UPDATE parties SET mc_share = ?, mc_server = ? WHERE id = ?").bind(share, server, p.id).run();
      return json({ party: await partyView(env, u, await partyOf(env, u.id)), invites: await partyInvites(env, u.id) });
    }

    // ---- "What should we play?": shared game lists, a vote or a wheel, then the winner's lobby ----
    if (path === "/me/games" && method === "POST") {
      const { share, games } = await body(req);
      if (typeof share !== "boolean") return fail("Share or not?");
      const q = (sql, ...a) => env.DB.prepare(sql).bind(...a);
      if (!share) {
        await env.DB.batch([q("UPDATE users SET share_games = 0 WHERE id = ?", u.id), q("DELETE FROM user_games WHERE user = ?", u.id)]);
        return json({ sharing: false, count: 0 });
      }
      if (!Array.isArray(games) || games.length > SHARE_MAX) return fail("Too many games to share");
      const seen = new Map();
      for (const g of games) {
        const key = typeof g?.key === "string" ? g.key : "";
        const name = typeof g?.name === "string" ? g.name.trim() : "";
        if (!GAME_KEY.test(key) || key.length > 80 || !name || name.length > 100) return fail("A game in the list doesn't look right");
        const mp = g.mp === true ? 1 : g.mp === false ? 0 : null;
        const was = seen.get(key);
        // the same game on two stores: keep one, multiplayer if either copy says so
        seen.set(key, { key, name: was?.name ?? name, mp: was?.mp === 1 || mp === 1 ? 1 : was ? (was.mp ?? mp) : mp });
      }
      const rows = [...seen.values()];
      const batch = [q("UPDATE users SET share_games = 1 WHERE id = ?", u.id), q("DELETE FROM user_games WHERE user = ?", u.id)];
      // 25 rows (100 values) a statement: D1's limit on bound values
      for (let i = 0; i < rows.length; i += 25) {
        const part = rows.slice(i, i + 25);
        batch.push(q(`INSERT INTO user_games (user, key, name, mp) VALUES ${part.map(() => "(?, ?, ?, ?)").join(", ")}`, ...part.flatMap((r) => [u.id, r.key, r.name, r.mp])));
      }
      await env.DB.batch(batch);
      return json({ sharing: true, count: rows.length });
    }
    if (path === "/party/games" && method === "GET") {
      const p = await partyOf(env, u.id);
      if (!p) return fail("You're not in a party", 404);
      const you = await env.DB.prepare("SELECT share_games FROM users WHERE id = ?").bind(u.id).first();
      return json({ ...(await partyGames(env, p)), you_share: !!you?.share_games });
    }
    if (path === "/party/poll" && method === "POST") {
      const p = await partyOf(env, u.id);
      if (!p) return fail("You're not in a party", 404);
      if (p.owner !== u.id) return fail("Only the party leader can start a vote", 403);
      const { kind, options, seconds = 30 } = await body(req);
      if (kind !== "vote" && kind !== "wheel") return fail("A vote or a wheel?");
      const keys = Array.isArray(options) ? [...new Set(options.map(String))] : [];
      if (keys.length < POLL_OPTIONS[0] || keys.length > POLL_OPTIONS[1]) return fail("Pick 2–12 games");
      if (kind === "vote" && (!Number.isInteger(seconds) || seconds < POLL_SECONDS[0] || seconds > POLL_SECONDS[1])) return fail("A vote lasts 10–120 seconds");
      // only games someone in the party shares, under their shared name
      const shared = new Map((await partyGames(env, p)).games.map((g) => [g.key, g.name]));
      if (keys.some((k) => !shared.has(k))) return fail("Pick games the party shares");
      const opts = keys.map((k) => ({ key: k, name: shared.get(k) }));
      const t = now();
      const id = rand(8);
      await env.DB.batch([
        // a new one ends the one before it, uncounted
        env.DB.prepare("UPDATE party_polls SET status = 'cancelled' WHERE party = ? AND status = 'open'").bind(p.id),
        env.DB.prepare("INSERT INTO party_polls (id, party, kind, options, created, ends, winner) VALUES (?, ?, ?, ?, ?, ?, ?)").bind(
          id,
          p.id,
          kind,
          JSON.stringify(opts),
          t,
          t + (kind === "wheel" ? WHEEL_SPIN : seconds),
          kind === "wheel" ? keys[pickIndex(keys.length)] : null,
        ),
      ]);
      return json({ party: await partyView(env, u, p), invites: await partyInvites(env, u.id) });
    }
    if ((path === "/party/poll/vote" || path === "/party/poll/cancel") && method === "POST") {
      const p = await partyOf(env, u.id);
      if (!p) return fail("You're not in a party", 404);
      const poll = await env.DB.prepare("SELECT * FROM party_polls WHERE party = ? ORDER BY created DESC LIMIT 1").bind(p.id).first();
      if (!poll || poll.status !== "open" || now() >= poll.ends) return fail("That vote has ended", 409);
      if (path.endsWith("/cancel")) {
        if (p.owner !== u.id) return fail("Only the party leader can do that", 403);
        await env.DB.prepare("UPDATE party_polls SET status = 'cancelled' WHERE id = ? AND status = 'open'").bind(poll.id).run();
      } else {
        const { option } = await body(req);
        if (poll.kind !== "vote") return fail("The wheel picks this one");
        if (!JSON.parse(poll.options).some((o) => o.key === option)) return fail("That game isn't in the vote");
        // one vote each; voting again moves it
        await env.DB.prepare("INSERT INTO party_votes (poll, user, option) VALUES (?, ?, ?) ON CONFLICT (poll, user) DO UPDATE SET option = excluded.option").bind(poll.id, u.id, option).run();
      }
      return json({ party: await partyView(env, u, p), invites: await partyInvites(env, u.id) });
    }
    const pa = /^\/party\/(join|invite|accept|decline|leave|kick|leader|settings|disband)$/.exec(path);
    if (pa && method === "POST") {
      const b = await body(req);
      const done = async () => {
        const p = await partyOf(env, u.id);
        return json({ party: p ? await partyView(env, u, p) : null, invites: await partyInvites(env, u.id) });
      };
      if (pa[1] === "join" || pa[1] === "accept" || pa[1] === "decline") {
        let target;
        if (pa[1] === "join") {
          if (typeof b.code !== "string" || !/^[A-Za-z0-9]{8}$/.test(b.code.trim())) return fail("That party code doesn't look right");
          target = await env.DB.prepare("SELECT p.id, p.privacy FROM parties p WHERE p.code = ?").bind(b.code.trim().toUpperCase()).first();
          if (!target) return fail("No party has that code", 404);
        } else {
          target = await env.DB.prepare("SELECT p.id, p.privacy FROM parties p WHERE p.id = ?").bind(String(b.party)).first();
        }
        const invited = target && (await env.DB.prepare("SELECT 1 FROM party_invites WHERE party = ? AND user = ? AND created > ?").bind(target.id, u.id, now() - PARTY_INVITE_TTL).first());
        if (pa[1] === "decline") {
          await env.DB.prepare("DELETE FROM party_invites WHERE party = ? AND user = ?").bind(String(b.party), u.id).run();
          return done();
        }
        if (pa[1] === "accept" && !invited) return fail("That invite has ended", 404);
        if (!invited) {
          const held = await env.DB.prepare("SELECT 1 FROM party_kicks WHERE party = ? AND user = ? AND until > ?").bind(target.id, u.id, now()).first();
          if (held) return fail("You can't join this party right now", 403);
          if (target.privacy === "invite") return fail("This party is invite-only", 403);
          if (target.privacy === "friends") {
            const friend = await env.DB.prepare(
              "SELECT 1 FROM group_members m JOIN friends f ON f.accepted = 1 AND ((f.a = ?2 AND f.b = m.user) OR (f.b = ?2 AND f.a = m.user)) WHERE m.grp = ?1 LIMIT 1",
            ).bind(target.id, u.id).first();
            if (!friend) return fail("Only friends of someone in this party can join", 403);
          }
        }
        const mine = await partyOf(env, u.id);
        if (mine?.id === target.id) return done();
        const err = await partyAdd(env, u.id, target.id);
        if (err) return fail(err, 409);
        await env.DB.prepare("DELETE FROM party_kicks WHERE party = ? AND user = ?").bind(target.id, u.id).run();
        return done();
      }
      const p = await partyOf(env, u.id);
      if (!p) return fail("You're not in a party", 404);
      const leader = p.owner === u.id;
      const inParty = async (id) => !!(await env.DB.prepare("SELECT 1 FROM group_members WHERE grp = ? AND user = ?").bind(p.id, String(id)).first());
      if (pa[1] === "leave") {
        await partyRemove(env, p, u.id);
        return done();
      }
      if (pa[1] === "invite") {
        const who = String(b.id);
        if (p.privacy === "invite" && !leader) return fail("Only the leader can invite to this party", 403);
        if (!(await areFriends(env, u.id, who))) return fail("You can only invite friends", 403);
        if (await inParty(who)) return fail("They're already in the party", 409);
        await env.DB.prepare("INSERT INTO party_invites (party, user, sender, created) VALUES (?, ?, ?, ?) ON CONFLICT (party, user) DO UPDATE SET sender = excluded.sender, created = excluded.created")
          .bind(p.id, who, u.id, now())
          .run();
        return done();
      }
      if (!leader) return fail("Only the party leader can do that", 403);
      if (pa[1] === "kick") {
        const who = String(b.id);
        if (who === u.id || !(await inParty(who))) return fail("They're not in the party", 404);
        await partyRemove(env, p, who);
        await env.DB.batch([
          env.DB.prepare("DELETE FROM party_invites WHERE party = ? AND user = ?").bind(p.id, who),
          env.DB.prepare("INSERT INTO party_kicks (party, user, until) VALUES (?, ?, ?) ON CONFLICT (party, user) DO UPDATE SET until = excluded.until").bind(p.id, who, now() + PARTY_KICK_HOLD),
        ]);
        return done();
      }
      if (pa[1] === "leader") {
        const who = String(b.id);
        if (who === u.id || !(await inParty(who))) return fail("They're not in the party", 404);
        await env.DB.prepare("UPDATE groups SET owner = ? WHERE id = ? AND owner = ?").bind(who, p.id, u.id).run();
        return done();
      }
      if (pa[1] === "settings") {
        if (b.privacy !== undefined && !PARTY_PRIVACY.includes(b.privacy)) return fail("Unknown privacy");
        if (b.privacy) await env.DB.prepare("UPDATE parties SET privacy = ? WHERE id = ?").bind(b.privacy, p.id).run();
        // a new code: the old one stops working
        if (b.new_code === true) await env.DB.prepare("UPDATE parties SET code = ? WHERE id = ?").bind(await newPartyCode(env), p.id).run();
        return done();
      }
      if (pa[1] === "disband") {
        await partyDelete(env, p.id);
        return done();
      }
    }

    // ---- groups ----
    if (path === "/groups" && method === "POST") {
      const { name, members } = await body(req);
      if (typeof name !== "string" || !name.trim() || name.length > 40) return fail("Group name: 1–40 characters");
      if (!Array.isArray(members) || !members.length || members.length > 9) return fail("Pick 1–9 friends");
      for (const f of members) if (!(await areFriends(env, u.id, String(f)))) return fail("You can only add friends", 403);
      const id = rand(8);
      const batch = [env.DB.prepare("INSERT INTO groups (id, name, owner, created) VALUES (?, ?, ?, ?)").bind(id, name.trim(), u.id, now())];
      for (const m of [u.id, ...new Set(members.map(String))]) batch.push(env.DB.prepare("INSERT OR IGNORE INTO group_members (grp, user, joined) VALUES (?, ?, ?)").bind(id, m, now()));
      await env.DB.batch(batch);
      return json({ id });
    }
    if (path === "/groups" && method === "GET") {
      const gs = await env.DB.prepare(
        `SELECT g.id, g.name, g.owner, mm.last_read,
           (SELECT COUNT(*) FROM group_messages x WHERE x.grp = g.id AND x.sender != ?1 AND x.id > mm.last_read) AS unread,
           (SELECT MAX(created) FROM group_messages x WHERE x.grp = g.id) AS active
         FROM groups g JOIN group_members mm ON mm.grp = g.id AND mm.user = ?1 WHERE g.kind != 'party' ORDER BY COALESCE(active, g.created) DESC`,
      ).bind(u.id).all();
      const out = [];
      for (const g of gs.results) {
        const ms = await env.DB.prepare("SELECT u.id, u.name, u.avatar FROM group_members mm JOIN users u ON u.id = mm.user WHERE mm.grp = ?").bind(g.id).all();
        const last = await env.DB.prepare("SELECT x.kind, x.body, x.sender, u.name AS sender_name FROM group_messages x JOIN users u ON u.id = x.sender WHERE x.grp = ? ORDER BY x.id DESC LIMIT 1").bind(g.id).first();
        out.push({ id: g.id, name: g.name, owner: g.owner === u.id, unread: g.unread, last_read: g.last_read, members: ms.results, last: last ? { ...last, mine: last.sender === u.id } : null });
      }
      return json(out);
    }
    const gpath = /^\/groups\/([0-9a-f]{16})\/(messages|add|leave)$/.exec(path);
    if (gpath) {
      const grp = gpath[1];
      if (!(await member(env, grp, u.id))) return fail("You're not in that group", 403);
      if (gpath[2] !== "messages" && (await env.DB.prepare("SELECT 1 FROM groups WHERE id = ? AND kind = 'party'").bind(grp).first())) return fail("Use the party's own buttons for that");
      if (gpath[2] === "messages" && method === "POST") {
        const mb = messageBody(await body(req));
        if (typeof mb === "string") return fail(mb);
        if (mb[0] === "mcsync" && !(await env.DB.prepare("SELECT 1 FROM mc_shares WHERE id = ? AND owner = ?").bind(mb[1], u.id).first())) return fail("Unknown profile", 404);
        const reply = await replyIn("g", grp, grp, mb[2]);
        const r = await env.DB.prepare("INSERT INTO group_messages (grp, sender, kind, body, created, reply_to) VALUES (?, ?, ?, ?, ?, ?)").bind(grp, u.id, mb[0], mb[1], now(), reply).run();
        return json({ id: r.meta.last_row_id });
      }
      if (gpath[2] === "messages" && method === "GET") {
        const after = Number(url.searchParams.get("after") ?? 0) || 0;
        const rows = await env.DB.prepare(
          `SELECT x.id, x.sender, u.name AS sender_name, u.avatar AS sender_avatar, x.kind, x.body, x.created, x.edited, x.pinned, x.reply_to, rm.kind AS reply_kind, rm.body AS reply_body, ru.name AS reply_name,
             c.name AS clip_name, c.size AS clip_size, c.uploaded AS clip_ready, c.created AS clip_created
           FROM group_messages x JOIN users u ON u.id = x.sender LEFT JOIN clips c ON x.kind = 'clip' AND c.id = x.body
           LEFT JOIN group_messages rm ON rm.id = x.reply_to AND rm.grp = x.grp LEFT JOIN users ru ON ru.id = rm.sender
           WHERE x.grp = ? AND x.id > ? ORDER BY x.id DESC LIMIT 100`,
        ).bind(grp, after).all();
        const top = rows.results[0]?.id;
        if (top) await env.DB.prepare("UPDATE group_members SET last_read = MAX(last_read, ?) WHERE grp = ? AND user = ?").bind(top, grp, u.id).run();
        return json(
          rows.results.reverse().map((r) => ({
            id: r.id,
            mine: r.sender === u.id,
            sender: { id: r.sender, name: r.sender_name, avatar: r.sender_avatar },
            kind: r.kind,
            text: r.kind === "text" ? r.body : null,
            invite: r.kind === "invite" ? JSON.parse(r.body) : null,
            mcsync: r.kind === "mcsync" ? r.body : null,
            lobby: r.kind === "lobby" ? r.body : null,
            clip: r.kind === "clip" ? { id: r.body, name: r.clip_name, size: r.clip_size, ready: !!r.clip_ready && r.clip_created > now() - KEEP } : null,
            created: r.created,
            ...extras(r),
          })),
        );
      }
      if (gpath[2] === "add" && method === "POST") {
        const { id } = await body(req);
        if (!(await areFriends(env, u.id, String(id)))) return fail("You can only add friends", 403);
        const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM group_members WHERE grp = ?").bind(grp).first();
        if (n.n >= 10) return fail("A group has up to 10 people");
        await env.DB.prepare("INSERT OR IGNORE INTO group_members (grp, user, joined) VALUES (?, ?, ?)").bind(grp, String(id), now()).run();
        return json({ ok: true });
      }
      if (gpath[2] === "leave" && method === "POST") {
        await env.DB.prepare("DELETE FROM group_members WHERE grp = ? AND user = ?").bind(grp, u.id).run();
        const left = await env.DB.prepare("SELECT COUNT(*) AS n FROM group_members WHERE grp = ?").bind(grp).first();
        if (!left.n) await env.DB.batch([env.DB.prepare("DELETE FROM group_messages WHERE grp = ?").bind(grp), env.DB.prepare("DELETE FROM groups WHERE id = ?").bind(grp)]);
        return json({ ok: true });
      }
    }

    // ---- chess between friends: the server keeps the moves and whose turn it is ----
    if (path === "/chess" && method === "POST") {
      const { friend, clock = "none" } = await body(req);
      if (!["none", "1+1", "5"].includes(clock)) return fail("Invalid clock");
      const ms = clock === "5" ? 300000 : clock === "1+1" ? 60000 : 0;
      if (!(await areFriends(env, u.id, String(friend)))) return fail("You can only play friends", 403);
      const id = rand(8);
      const meWhite = crypto.getRandomValues(new Uint8Array(1))[0] < 128;
      const [white, black] = meWhite ? [u.id, String(friend)] : [String(friend), u.id];
      const [a, b] = pair(u.id, String(friend));
      await env.DB.batch([
        env.DB.prepare("INSERT INTO chess (id, white, black, inviter, status, created, updated, clock, white_ms, black_ms) VALUES (?, ?, ?, ?, 'invited', ?, ?, ?, ?, ?)").bind(id, white, black, u.id, now(), now(), clock, ms, ms),
        env.DB.prepare("INSERT INTO messages (a, b, sender, kind, body, created) VALUES (?, ?, ?, 'chess', ?, ?)").bind(a, b, u.id, id, now()),
      ]);
      return json({ id });
    }
    const cg = /^\/chess\/([0-9a-f]{16})(\/(accept|move|end))?$/.exec(path);
    if (cg) {
      const g = await env.DB.prepare("SELECT * FROM chess WHERE id = ?").bind(cg[1]).first();
      if (!g || (g.white !== u.id && g.black !== u.id)) return fail("No such game", 404);
      const moves = g.moves ? g.moves.split(" ") : [];
      const side = moves.length % 2 ? "b" : "w";
      const at = Date.now();
      const time = { w: g.white_ms, b: g.black_ms };
      const result = (winner, reason) => JSON.stringify({ winner, reason });
      const original = g.status;
      if (original === "playing" && g.tick && g.clock !== "none") {
        time[side] = Math.max(0, time[side] - Math.max(0, at - g.tick));
        if (!time[side]) g.result = result(side === "w" ? "b" : "w", "time");
      }
      if (!g.result && method === "POST") {
        if (cg[3] === "accept") {
          if (g.inviter === u.id || original !== "invited") return fail("Nothing to accept");
          g.status = "playing";
        } else if (original !== "playing") return fail("The game isn't on");
        else if (cg[3] === "move") {
          const { ply, uci } = await body(req);
          if (typeof uci !== "string" || !/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) return fail("Invalid move");
          if (ply !== moves.length || (side === "w" ? g.white : g.black) !== u.id) return fail("Out of turn", 409);
          const board = new Chess();
          try {
            for (const m of [...moves, uci]) {
              const legal = board.move({ from: m.slice(0, 2), to: m.slice(2, 4), promotion: m[4] });
              if (legal.lan !== m) return fail("Invalid move");
            }
          } catch { return fail("Invalid move"); }
          moves.push(uci);
          if (g.clock === "1+1") time[side] += 1000;
          if (board.isCheckmate()) g.result = result(side, "checkmate");
          else if (board.isDraw()) g.result = result(null, "draw");
        } else if (cg[3] === "end") {
          if ((await body(req)).reason !== "resign") return fail("Invalid result");
          g.result = result(u.id === g.white ? "b" : "w", "resign");
        } else return fail("Invalid action");
      }
      if (original !== "over" && (g.result || method === "POST")) {
        if (g.result) g.status = "over";
        const saved = await env.DB.prepare(
          "UPDATE chess SET moves=?,status=?,result=?,white_ms=?,black_ms=?,tick=?,updated=? WHERE id=? AND status=? AND moves=?"
        ).bind(moves.join(" "), g.status, g.result, time.w, time.b, at, now(), g.id, original, g.moves).run();
        if (!saved.meta.changes) return fail("Game changed", 409);
      }
      const names = await env.DB.prepare("SELECT id, name FROM users WHERE id IN (?, ?)").bind(g.white, g.black).all();
      const nm = (id) => names.results.find((r) => r.id === id)?.name ?? "?";
      return json({ id: g.id, white: { id: g.white, name: nm(g.white) }, black: { id: g.black, name: nm(g.black) }, you: g.white === u.id ? "w" : "b", moves, clock: g.clock, time, status: g.status, result: g.result ? JSON.parse(g.result) : null, invited_by_you: g.inviter === u.id });
    }

    // ---- game lobbies: friends in a chat join, then the host starts the game on everyone's PC ----
    if (path === "/lobby" && method === "POST") {
      const { scope, chat, game } = await body(req);
      if (typeof game !== "string" || !game.trim() || game.length > 80) return fail("Pick a game");
      if (!(await chatOk(scope, String(chat)))) return fail("Unknown chat");
      // in a party the leader picks the game
      if (scope === "g" && (await env.DB.prepare("SELECT 1 FROM groups WHERE id = ? AND kind = 'party' AND owner != ?").bind(String(chat), u.id).first())) return fail("Only the party leader can pick the game", 403);
      const id = rand(8);
      const msg =
        scope === "d"
          ? env.DB.prepare("INSERT INTO messages (a, b, sender, kind, body, created) VALUES (?, ?, ?, 'lobby', ?, ?)").bind(...pair(u.id, String(chat)), u.id, id, now())
          : env.DB.prepare("INSERT INTO group_messages (grp, sender, kind, body, created) VALUES (?, ?, 'lobby', ?, ?)").bind(String(chat), u.id, id, now());
      await env.DB.batch([
        env.DB.prepare("INSERT INTO lobbies (id, host, game, scope, chat, created) VALUES (?, ?, ?, ?, ?, ?)").bind(id, u.id, game.trim(), scope, String(chat), now()),
        env.DB.prepare("INSERT INTO lobby_members (lobby, user, joined) VALUES (?, ?, ?)").bind(id, u.id, now()),
        msg,
      ]);
      return json({ id });
    }
    const lb = /^\/lobby\/([0-9a-f]{16})(\/(join|leave|start|close|ready))?$/.exec(path);
    if (lb) {
      const l = await env.DB.prepare("SELECT * FROM lobbies WHERE id = ?").bind(lb[1]).first();
      // only the people of the chat it was posted in (for a DM, chat is the friend the host asked)
      const inChat = l && (l.host === u.id || (l.scope === "d" ? l.chat === u.id && (await areFriends(env, u.id, l.host)) : await member(env, l.chat, u.id)));
      if (!inChat) return fail("No such lobby", 404);
      const view = async () => {
        const ms = await env.DB.prepare("SELECT us.id, us.name, m.ready FROM lobby_members m JOIN users us ON us.id = m.user WHERE m.lobby = ? ORDER BY m.joined, m.rowid").bind(l.id).all();
        const host = l.host === u.id ? u.name : (await env.DB.prepare("SELECT name FROM users WHERE id = ?").bind(l.host).first())?.name ?? "?";
        const members = ms.results.map((m) => ({ ...m, ready: !!m.ready }));
        return { id: l.id, game: l.game, status: l.status, host: { id: l.host, name: host }, members, ready: members.filter((m) => m.ready).length, you_ready: members.some((m) => m.id === u.id && m.ready), you_in: ms.results.some((m) => m.id === u.id), you_host: l.host === u.id, max: LOBBY_MAX };
      };
      if (!lb[3] && method === "GET") return json(await view());
      if (method !== "POST") return fail("Not found", 404);
      if (lb[3] === "join") {
        if (l.status !== "open") return fail("This lobby isn't open");
        const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM lobby_members WHERE lobby = ?").bind(l.id).first();
        if (n.n >= LOBBY_MAX) return fail("This lobby is full");
        await env.DB.prepare("INSERT OR IGNORE INTO lobby_members (lobby, user, joined) VALUES (?, ?, ?)").bind(l.id, u.id, now()).run();
      } else if (lb[3] === "leave" && l.host !== u.id) {
        await env.DB.prepare("DELETE FROM lobby_members WHERE lobby = ? AND user = ?").bind(l.id, u.id).run();
      } else if (lb[3] === "ready") {
        // only a member of the open lobby, and only their own state
        const { ready } = await body(req);
        if (typeof ready !== "boolean") return fail("Ready or not?");
        if (!(await env.DB.prepare("SELECT 1 FROM lobby_members WHERE lobby = ? AND user = ?").bind(l.id, u.id).first())) return fail("Join the lobby first", 403);
        if (l.status !== "open") return fail("This lobby isn't open");
        const changed = await env.DB.prepare("UPDATE lobby_members SET ready = ? WHERE lobby = ? AND user = ? AND EXISTS (SELECT 1 FROM lobbies WHERE id = lobby_members.lobby AND status = 'open')").bind(ready ? 1 : 0, l.id, u.id).run();
        if (!changed.meta.changes) return fail("Lobby membership changed", 409);
        // a party's lobby starts by itself once two or more are in and all of them are ready
        if (ready && l.scope === "g" && (await env.DB.prepare("SELECT 1 FROM groups WHERE id = ? AND kind = 'party'").bind(l.chat).first())) {
          const r = await env.DB.prepare("SELECT COUNT(*) AS n, SUM(ready) AS ready FROM lobby_members WHERE lobby = ?").bind(l.id).first();
          if (r.n >= 2 && r.ready === r.n) {
            const go = await env.DB.prepare("UPDATE lobbies SET status = 'started' WHERE id = ? AND status = 'open'").bind(l.id).run();
            if (go.meta.changes) l.status = "started";
          }
        }
      } else if (lb[3] === "start" || lb[3] === "close" || lb[3] === "leave") {
        // the host leaving closes it
        if (l.host !== u.id) return fail("Only the host can do that", 403);
        if (l.status !== "open") return fail("This lobby isn't open");
        l.status = lb[3] === "start" ? "started" : "closed";
        await env.DB.prepare("UPDATE lobbies SET status = ? WHERE id = ?").bind(l.status, l.id).run();
      }
      return json(await view());
    }

    // ---- voice calls: the server only relays the setup (offers, answers, network candidates) ----
    if (path === "/call" && method === "POST") {
      const { scope, chat } = await body(req);
      if (!(await chatOk(scope, String(chat)))) return fail("Unknown chat");
      const key = callChat(scope, u.id, String(chat));
      // one call per chat: a live one is joined instead
      const live = await env.DB.prepare(
        "SELECT c.id FROM calls c WHERE c.scope = ? AND c.chat = ? AND c.ended IS NULL AND EXISTS (SELECT 1 FROM call_members m WHERE m.call = c.id AND m.seen > ?)",
      ).bind(scope, key, now() - CALL_STALE).first();
      if (live) return json({ id: live.id });
      const id = rand(8);
      await env.DB.batch([
        env.DB.prepare("UPDATE calls SET ended = ? WHERE scope = ? AND chat = ? AND ended IS NULL").bind(now(), scope, key),
        env.DB.prepare("INSERT INTO calls (id, scope, chat, host, created) VALUES (?, ?, ?, ?, ?)").bind(id, scope, key, u.id, now()),
      ]);
      return json({ id });
    }
    const cl = /^\/call\/([0-9a-f]{16})(\/(join|leave|poll|signal))?$/.exec(path);
    if (cl) {
      const c = await env.DB.prepare("SELECT * FROM calls WHERE id = ?").bind(cl[1]).first();
      const inChat =
        c && (c.scope === "d" ? (c.chat.slice(0, 16) === u.id || c.chat.slice(16) === u.id) && (await areFriends(env, c.chat.slice(0, 16), c.chat.slice(16))) : await member(env, c.chat, u.id));
      if (!inChat) return fail("No such call", 404);
      const members = async () =>
        (
          await env.DB.prepare("SELECT us.id, us.name, us.avatar, m.muted, m.deafened, m.speaking FROM call_members m JOIN users us ON us.id = m.user WHERE m.call = ? AND m.seen > ? ORDER BY m.rowid")
            .bind(c.id, now() - CALL_STALE)
            .all()
        ).results.map((m) => ({ ...m, muted: !!m.muted, deafened: !!m.deafened, speaking: !!m.speaking && !m.muted }));
      const view = async () => {
        const who = c.scope === "g" ? (await env.DB.prepare("SELECT name FROM groups WHERE id = ?").bind(c.chat).first())?.name : null;
        const host = (await env.DB.prepare("SELECT name FROM users WHERE id = ?").bind(c.host).first())?.name ?? "?";
        return { id: c.id, group: who ?? null, host: { id: c.host, name: host }, members: await members(), ended: !!c.ended };
      };
      if (!cl[3] && method === "GET") return json(await view());
      if (method !== "POST") return fail("Not found", 404);
      if (cl[3] === "join") {
        if (c.ended) return fail("This call has ended");
        const ms = await members();
        if (!ms.some((m) => m.id === u.id) && ms.length >= CALL_MAX) return fail(`Calls are for up to ${CALL_MAX} people`);
        // a fresh join: what was left for me from before is stale
        await env.DB.batch([
          env.DB.prepare("INSERT INTO call_members (call, user, seen) VALUES (?, ?, ?) ON CONFLICT (call, user) DO UPDATE SET seen = excluded.seen").bind(c.id, u.id, now()),
          env.DB.prepare("DELETE FROM call_signals WHERE call = ? AND (recipient = ? OR sender = ?)").bind(c.id, u.id, u.id),
        ]);
        return json(await view());
      }
      if (cl[3] === "leave") {
        await env.DB.batch([
          env.DB.prepare("DELETE FROM call_members WHERE call = ? AND user = ?").bind(c.id, u.id),
          env.DB.prepare("DELETE FROM call_signals WHERE call = ? AND (recipient = ? OR sender = ?)").bind(c.id, u.id, u.id),
        ]);
        if (!(await members()).length) await env.DB.prepare("UPDATE calls SET ended = ? WHERE id = ? AND ended IS NULL").bind(now(), c.id).run();
        return json({ ok: true });
      }
      if (cl[3] === "signal") {
        const { to, data } = await body(req);
        if (typeof data !== "string" || !data || data.length > MAX_SIGNAL) return fail("Invalid signal");
        if (!(await members()).some((m) => m.id === to) || to === u.id) return fail("They're not in the call", 409);
        await env.DB.prepare("INSERT INTO call_signals (call, sender, recipient, body, created) VALUES (?, ?, ?, ?, ?)").bind(c.id, u.id, to, data, now()).run();
        return json({ ok: true });
      }
      // poll: I'm still here; who is, and what was sent to me (each signal is handed out once)
      // with the poll comes what the others should see of me: mic off, sound off, talking
      const st = await body(req);
      const flag = (k) => (typeof st[k] === "boolean" ? (st[k] ? 1 : 0) : null);
      const mine = await env.DB.prepare("UPDATE call_members SET seen = ?, muted = COALESCE(?, muted), deafened = COALESCE(?, deafened), speaking = COALESCE(?, speaking) WHERE call = ? AND user = ?")
        .bind(now(), flag("muted"), flag("deafened"), flag("speaking"), c.id, u.id)
        .run();
      if (!mine.meta.changes) return fail("You're not in this call", 409);
      const sig = await env.DB.prepare("SELECT id, sender, body FROM call_signals WHERE call = ? AND recipient = ? ORDER BY id").bind(c.id, u.id).all();
      if (sig.results.length) await env.DB.prepare("DELETE FROM call_signals WHERE call = ? AND recipient = ? AND id <= ?").bind(c.id, u.id, sig.results.at(-1).id).run();
      return json({ members: await members(), signals: sig.results.map((r) => ({ from: r.sender, data: r.body })) });
    }

    // clips shared with me (and the ones I sent), newest first
    if (method === "GET" && path === "/inbox") {
      const got = await env.DB.prepare(
        `SELECT c.id, c.name, c.size, c.created, s.seen, u.name AS sender FROM shares s JOIN clips c ON c.id = s.clip
         JOIN users u ON u.id = c.owner WHERE s.recipient = ? AND c.uploaded = 1 ORDER BY c.created DESC`,
      )
        .bind(u.id)
        .all();
      return json(got.results.map((r) => ({ ...r, seen: !!r.seen, expires: r.created + KEEP })));
    }

    return fail("Not found", 404);
  },

  // daily: clips past a week, and uploads that never finished, go
  async scheduled(_event, env) {
    await env.DB.prepare("DELETE FROM messages WHERE created < ?").bind(now() - KEEP_MESSAGES).run();
    await env.DB.prepare("DELETE FROM group_messages WHERE created < ?").bind(now() - KEEP_MESSAGES).run();
    await env.DB.prepare("DELETE FROM typing WHERE at < ?").bind(now() - DAY).run();
    await env.DB.batch([
      env.DB.prepare("DELETE FROM email_codes WHERE expires < ?").bind(now()),
      env.DB.prepare("DELETE FROM auth_limit WHERE expires < ?").bind(now()),
      env.DB.prepare("DELETE FROM call_signals WHERE created < ?").bind(now() - DAY),
      env.DB.prepare("DELETE FROM call_members WHERE call IN (SELECT id FROM calls WHERE created < ?)").bind(now() - DAY),
      env.DB.prepare("DELETE FROM calls WHERE created < ?").bind(now() - DAY),
      env.DB.prepare("DELETE FROM lobby_members WHERE lobby IN (SELECT id FROM lobbies WHERE created < ?)").bind(now() - DAY),
      env.DB.prepare("DELETE FROM lobbies WHERE created < ?").bind(now() - DAY),
    ]);
    const old = await env.DB.prepare("SELECT id FROM clips WHERE created < ? OR (uploaded = 0 AND created < ?)").bind(now() - KEEP, now() - DAY).all();
    for (const { id } of old.results) {
      await env.CLIPS.delete(id);
      await env.DB.batch([env.DB.prepare("DELETE FROM shares WHERE clip = ?").bind(id), env.DB.prepare("DELETE FROM clips WHERE id = ?").bind(id)]);
    }
  },
};

// The native client first stretches the password with Argon2id. Treat its output like a password.
async function verifier(secret, salt) {
  const encode = text => new TextEncoder().encode(text);
  const key = await crypto.subtle.importKey("raw", encode(secret), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt: encode(salt), hash: "SHA-256", iterations: 100000 }, key, 256);
  return salt + "." + btoa(String.fromCharCode(...new Uint8Array(bits)));
}
async function emailAuth(req, env, action) {
  const { email, secret, pin, name, purpose } = (await body(req)) ?? {};
  if (!["create", "link", "reset", "login"].includes(purpose) || !["send", "finish"].includes(action)) return fail("Invalid request");
  if (typeof email !== "string" || email.length > 254 || !/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(email)) return fail("Invalid email");
  const key = await sha256(email);
  const query = (sql, ...args) => env.DB.prepare(sql).bind(...args);
  const current = purpose === "link" ? await me(req, env) : null;
  if (purpose === "link" && (!current || current.email_key)) return fail("Cannot link account", 403);
  const ip = await sha256(req.headers.get("cf-connecting-ip") ?? "local");
  for (const [bucket, max] of [["ip:" + ip, 30], ["email:" + key, action === "send" ? 3 : 10]]) {
    const row = await query("INSERT INTO auth_limit VALUES (?,1,?) ON CONFLICT(bucket) DO UPDATE SET attempts = CASE WHEN expires <= ? THEN 1 ELSE attempts + 1 END, expires = CASE WHEN expires <= ? THEN excluded.expires ELSE expires END RETURNING attempts",
      action + bucket, now() + 900, now(), now()).first();
    if (row.attempts > max) return fail("Try again in 15 minutes", 429);
  }
  const user = await query("SELECT id,name,code,verifier FROM users WHERE email_key=?", key).first();
  const proof = code => sha256([key, purpose, current?.id ?? "", code].join("/"));
  if (action === "send") {
    if (!env.RESEND_API_KEY || !env.MAIL_FROM) return fail("Email delivery is not configured", 503);
    if (purpose === "login") return fail("Invalid request");
    if (!!user !== (purpose === "reset")) return json({ ok: true });
    const code = rand(12);
    await query("INSERT OR REPLACE INTO email_codes VALUES (?,?,?)", key, await proof(code), now() + 600).run();
    const sent = await fetch("https://api.resend.com/emails", {
      method: "POST", headers: { authorization: "Bearer " + env.RESEND_API_KEY, "content-type": "application/json" },
      body: JSON.stringify({ from: env.MAIL_FROM, to: [email], subject: "SOV · " + purpose,
        text: "SOV doğrulama kodun / Your SOV verification code\n\n" + code + "\n\n10 dakika geçerli. Kodu kimseyle paylaşma.\nValid for 10 minutes. Do not share this code." }),
    });
    return sent.ok ? json({ ok: true }) : fail("Email delivery failed", 502);
  }
  if (typeof secret !== "string" || !/^[a-f0-9]{64}$/.test(secret)) return fail("Invalid credentials");
  const token = rand(32);
  const hash = await sha256(token);
  const invalid = () => fail("Check your credentials or request a new code", 401);
  if (purpose === "login") {
    const check = await verifier(secret, user?.verifier.split(".")[0] ?? rand(16));
    if (!user || (await sha256(check)) !== (await sha256(user.verifier))) return invalid();
    const ok = await query("UPDATE users SET token_hash=? WHERE id=? AND verifier=?", hash, user.id, user.verifier).run();
    if (!ok.meta.changes) return invalid();
  } else {
    if (purpose === "create" && (!validName(name) || await query("SELECT id FROM users WHERE name_key=?", name.toLowerCase()).first())) return fail("Choose another name");
    if (typeof pin !== "string" || !/^[a-f0-9]{24}$/.test(pin)) return invalid();
    const taken = await query("DELETE FROM email_codes WHERE email_key=? AND proof=? AND expires>? RETURNING email_key", key, await proof(pin), now()).first();
    if (!taken || !!user !== (purpose === "reset")) return invalid();
    const password = await verifier(secret, rand(16));
    if (purpose === "create") {
      const id = rand(8), code = friendCode();
      const saved = await query("INSERT OR IGNORE INTO users (id,name,name_key,code,token_hash,created,seen,email_key,verifier) VALUES (?,?,?,?,?,?,?,?,?)",
        id, name, name.toLowerCase(), code, hash, now(), now(), key, password).run();
      if (!saved.meta.changes) return invalid();
      return json({ id, name, code, token });
    }
    if (current) {
      const linked = await query("UPDATE OR IGNORE users SET email_key=?,verifier=? WHERE id=? AND email_key IS NULL AND token_hash=?", key, password, current.id, current.token_hash).run();
      return linked.meta.changes ? json({ ok: true }) : invalid();
    }
    if (!(await query("UPDATE users SET verifier=?,token_hash=? WHERE id=? AND email_key=?", password, hash, user.id, key).run()).meta.changes) return invalid();
  }
  return json({ id: user.id, name: user.name, code: user.code, token });
}
