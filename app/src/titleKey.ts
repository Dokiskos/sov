// The same boiling-down of a game's name as the app's Rust side (crates/aurum-party, title_key), so a
// party's winning game is found in this PC's library even when its store names it a little differently.
const EDITIONS = [
  "game of the year edition", "game of the year", "goty edition", "goty", "definitive edition", "complete edition",
  "deluxe edition", "ultimate edition", "gold edition", "standard edition", "enhanced edition", "anniversary edition",
  "digital deluxe edition", "digital edition", "premium edition", "for windows 10", "for windows", "windows 10 edition",
  "windows edition", "pc edition", "steam edition", "epic edition",
];
const PLAIN: Record<string, string> = {};
for (const [to, from] of Object.entries({
  a: "àáâãäåā", ae: "æ", c: "çčć", e: "èéêëēę", i: "ìíîïıī", n: "ñń", o: "òóôõöøō", oe: "œ", u: "ùúûüū", y: "ýÿ", s: "şšś", g: "ğ", z: "žźż", l: "ł", ss: "ß", d: "đð", th: "þ",
}))
  for (const c of from) PLAIN[c] = to;

export function titleKey(name: string): string | null {
  let s = "";
  for (const c of name.toLowerCase()) {
    if ("™®©'’`".includes(c)) continue;
    if (c === "&" || c === "+") s += " and ";
    else if (/[a-z0-9]/.test(c)) s += c;
    else s += PLAIN[c] ?? " ";
  }
  const words = s.split(/\s+/).filter(Boolean);
  for (;;) {
    const joined = words.join(" ");
    const cut = EDITIONS.find((e) => joined.endsWith(e) && (joined.length === e.length || joined[joined.length - e.length - 1] === " "));
    if (!cut) break;
    const n = cut.split(" ").length;
    if (n >= words.length) break;
    words.splice(words.length - n, n);
  }
  if (words.length > 1 && words[0] === "the") words.shift();
  const key = words.join(" ").slice(0, 80).trimEnd();
  return key || null;
}
