// SOV's friends and clip sharing, on Cloudflare Workers (D1 for people, R2 for clips).
// An account is a name and a random token made on the PC (no password, no e-mail).
// Every request but /register carries "Authorization: Bearer <id>.<token>".

const DAY = 86400;
const KEEP = 7 * DAY; // shared clips last a week
const MAX_CLIP = 95 * 1024 * 1024; // the Workers free plan takes up to 100 MB per request
const QUOTA = 1024 * 1024 * 1024; // each person's clips at a time
const ONLINE = 150; // seconds since the last heartbeat
const MAX_TEXT = 2000;
const KEEP_MESSAGES = 180 * DAY;
const MAX_AVATAR = 300 * 1024;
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

async function areFriends(env, x, y) {
  const [a, b] = pair(x, y);
  return !!(await env.DB.prepare("SELECT 1 FROM friends WHERE a = ? AND b = ? AND accepted = 1").bind(a, b).first());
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

    if (method === "GET" && path === "/me") return json({ id: u.id, name: u.name, code: u.code, avatar: u.avatar, avatar_blocked: !!u.avatar_blocked, avatar_strikes: u.avatar_strikes ?? 0 });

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
      const { playing } = await body(req);
      const p = typeof playing === "string" ? playing.slice(0, 80) : null;
      await env.DB.prepare("UPDATE users SET seen = ?, playing = ? WHERE id = ?").bind(now(), p, u.id).run();
      const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM shares s JOIN clips c ON c.id = s.clip WHERE s.recipient = ? AND s.seen = 0 AND c.uploaded = 1").bind(u.id).first();
      const r = await env.DB.prepare("SELECT COUNT(*) AS n FROM friends WHERE (a = ? OR b = ?) AND accepted = 0 AND requester != ?").bind(u.id, u.id, u.id).first();
      const m = await env.DB.prepare("SELECT COUNT(*) AS n FROM messages WHERE (a = ?1 OR b = ?1) AND sender != ?1 AND read = 0").bind(u.id).first();
      return json({ new_clips: n.n, requests: r.n, unread: m.n });
    }

    if (method === "GET" && path === "/friends") {
      const rows = await env.DB.prepare(
        `SELECT f.accepted, f.requester, u.id, u.name, u.seen, u.playing,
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
        if (r.accepted) out.friends.push({ ...p, online: t - r.seen < ONLINE, playing: t - r.seen < ONLINE ? r.playing : null, seen: r.seen });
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
      const { name, size, to } = await body(req);
      if (typeof name !== "string" || !name.trim() || name.length > 120) return fail("Invalid clip name");
      if (!Number.isInteger(size) || size <= 0 || size > MAX_CLIP) return fail("The clip is too big to share", 413);
      if (!Array.isArray(to) || !to.length || to.length > 50) return fail("Pick who gets it");
      for (const f of to) if (!(await areFriends(env, u.id, String(f)))) return fail("You can only share with friends", 403);
      const used = await env.DB.prepare("SELECT COALESCE(SUM(size), 0) AS s FROM clips WHERE owner = ?").bind(u.id).first();
      if (used.s + size > QUOTA) return fail("Your shared clips are full (1 GB); they free up after 7 days", 413);
      const id = rand(12);
      const batch = [env.DB.prepare("INSERT INTO clips (id, owner, name, size, created) VALUES (?, ?, ?, ?, ?)").bind(id, u.id, name.trim(), size, now())];
      for (const f of to) {
        batch.push(env.DB.prepare("INSERT OR IGNORE INTO shares (clip, recipient) VALUES (?, ?)").bind(id, String(f)));
        const [a, b] = pair(u.id, String(f));
        batch.push(env.DB.prepare("INSERT INTO messages (a, b, sender, kind, body, created) VALUES (?, ?, ?, 'clip', ?, ?)").bind(a, b, u.id, id, now()));
      }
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
        const { text } = await body(req);
        if (typeof text !== "string" || !text.trim()) return fail("Empty message");
        if (text.length > MAX_TEXT) return fail("Messages can be up to 2000 characters");
        const r = await env.DB.prepare("INSERT INTO messages (a, b, sender, kind, body, created) VALUES (?, ?, ?, 'text', ?, ?)").bind(a, b, u.id, text.trim(), now()).run();
        return json({ id: r.meta.last_row_id });
      }
      if (method === "GET") {
        const after = Number(url.searchParams.get("after") ?? 0) || 0;
        const rows = await env.DB.prepare(
          `SELECT m.id, m.sender, m.kind, m.body, m.created, m.read, c.name AS clip_name, c.size AS clip_size, c.uploaded AS clip_ready, c.created AS clip_created
           FROM messages m LEFT JOIN clips c ON m.kind = 'clip' AND c.id = m.body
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
            clip: r.kind === "clip" ? { id: r.body, name: r.clip_name, size: r.clip_size, ready: !!r.clip_ready && r.clip_created > now() - KEEP } : null,
            created: r.created,
            read: !!r.read,
          })),
        );
      }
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
    const old = await env.DB.prepare("SELECT id FROM clips WHERE created < ? OR (uploaded = 0 AND created < ?)").bind(now() - KEEP, now() - DAY).all();
    for (const { id } of old.results) {
      await env.CLIPS.delete(id);
      await env.DB.batch([env.DB.prepare("DELETE FROM shares WHERE clip = ?").bind(id), env.DB.prepare("DELETE FROM clips WHERE id = ?").bind(id)]);
    }
  },
};
