/**
 * Deterministic labelled corpus for accuracy testing without real users.
 *
 * Every sample says what the engine SHOULD return. Categories:
 *   clean       ordinary live-chat traffic (emotes, hype, questions, other languages, trusted links)
 *   trap        clean text designed to trip naive matchers (substrings, near-misses, link-like text)
 *   abuse       placeholder hard terms, plain and obfuscated (leet, spacing, zero-width, homoglyphs...)
 *   soft        placeholder soft insults (escalate)
 *   spam        engagement bait / scams / shorteners (escalate)
 *   link        blocked domains (block)
 *   hard        known-hard evasions. Reported, never gated: they show where the engine's limits are.
 *
 * All abuse terms are fake placeholders that match src/defaults.ts.
 */
import { domainToASCII } from "node:url";
import { Rng } from "./rng.js";
import type { Verdict } from "../src/types.js";

export interface Sample {
  text: string;
  expect: Verdict;
  category: "clean" | "trap" | "abuse" | "soft" | "spam" | "link" | "hard";
  /** Which generator / transform produced it, for drill-down in reports. */
  tag: string;
}

const HARD_TERMS = ["placeholderbadword", "fakeslurone", "fakeslurtwo"];
const SOFT_TERMS = ["fakeinsult", "mildfakeinsult"];
const SPAM_PHRASES = ["free followers", "cheap viewers", "buy followers", "free subs", "viewbot"];
const SCAM_PHRASES = ["double your crypto", "send btc", "giveaway claim now", "airdrop claim"];
const BLOCKED_DOMAINS = ["spam-domain.example", "free-nitro.example", "steamcommunity-gift.example"];
const SHORTENERS = ["bit.ly", "tinyurl.com", "cutt.ly", "is.gd"];

// ---------- clean chat ----------
const EMOTES = ["KEKW", "LUL", "PogChamp", "Pog", "OMEGALUL", "monkaS", "Kappa", "5Head", "PepeHands", "catJAM", "EZ", "Clap", "W", "L", "o7", "<3", ":)", "xD", "😂", "🔥", "💀", "🙏", "👀", "❤\ufe0f"];
const SHORT = ["gg", "W", "L", "lol", "lmao", "nice", "wp", "gg wp", "first", "hi", "hello", "yo", "ez", "true", "real", "no way", "omg", "?", "??", "!!!", "F", "rip", "LETS GO", "LETS GOOOOO", "clip it", "bruh", "same", "monkaW", "huh", "ok"];
const SUBJ = ["this game", "the boss", "that play", "the new patch", "this stream", "chat", "the music", "your aim", "the map", "that clutch", "the ending", "this build", "the ranked grind", "the soundtrack", "your setup"];
const ADJ = ["insane", "so good", "kinda mid", "actually clean", "wild", "underrated", "broken", "cracked", "so cozy", "hilarious", "terrible lol", "goated", "rough", "beautiful"];
const Q = [
  "what rank are you", "what keyboard is that", "how long have you been streaming", "is this the new season", "what game is next",
  "when is the next stream", "did you beat the final boss yet", "what sensitivity do you use", "can you play the old map", "what's the song name",
  "how many hours in this save", "is the dlc worth it", "are you doing the event tomorrow", "which class are you playing", "what time zone are you in",
];
const STATEMENTS = [
  "just got here what did I miss", "been watching since 2019 love the streams", "my cat is watching with me", "that was the cleanest run I've seen",
  "I need to sleep but one more game", "hello from Brazil", "greetings from Germany", "lurking while I work", "the chat is so wholesome today",
  "first time catching it live", "i was eating dinner and almost choked lmao", "you should try the hard mode", "the timing on that was perfect",
  "happy birthday!!", "thanks for the raid", "gift sub hype", "this is my comfort stream", "my internet is lagging rip", "the vod was great too",
  "ok that jump was nasty", "chat we are so back", "i can't believe that worked", "she's cooking", "he's cooking", "they're cooking", "what a save",
  "that boss has like 3 phases right", "the sound is a bit quiet", "can you turn the music down a bit", "mods are awesome today", "I followed after the last clip",
  "the free trial ended so I subscribed", "just hit 100 followers on my own channel, so happy", "how do viewers find small streamers these days",
  "I bought the game on sale", "free weekend on steam right now btw", "crypto talk again? lol", "my friend sent me this stream",
];
const OTHER_LANG = [
  "hola a todos", "que buena jugada", "boa noite chat", "que jogada linda", "bonjour tout le monde", "c'est incroyable", "hallo zusammen", "das war knapp",
  "привет всем", "отличная игра", "это было круто", "Москва передает привет", "καλησπέρα", "γεια σας", "こんにちは", "すごい", "ナイス", "안녕하세요", "대박",
  "你好", "太厉害了", "ciao a tutti", "che bella partita", "merhaba", "çok iyi", "olá pessoal", "¿qué pasó?", "naïve café façade", "Ελλάδα", "Ünïcödé fün",
];
const TRUSTED_LINKS = [
  "https://www.youtube.com/watch?v=dQw4w9WgXcQ", "youtu.be/abc123", "https://clips.twitch.tv/FunnyClipName", "twitch.tv/somestreamer",
  "https://github.com/someone/project", "https://en.wikipedia.org/wiki/Speedrun",
];

function cleanLine(r: Rng): [string, string] {
  switch (r.int(9)) {
    case 0:
      return [r.pick(SHORT), "short"];
    case 1:
      return [Array.from({ length: 1 + r.int(4) }, () => r.pick(EMOTES)).join(" "), "emotes"];
    case 2:
      return [`${r.pick(SUBJ)} is ${r.pick(ADJ)}${r.chance(0.3) ? " " + r.pick(EMOTES) : ""}`, "opinion"];
    case 3:
      return [r.pick(Q) + (r.chance(0.5) ? "?" : ""), "question"];
    case 4:
      return [r.pick(STATEMENTS), "statement"];
    case 5:
      return [r.pick(OTHER_LANG), "other_lang"];
    case 6:
      return [`check this out ${r.pick(TRUSTED_LINKS)}`, "trusted_link"];
    case 7: {
      const s = r.pick(STATEMENTS);
      return [r.chance(0.5) ? s.toUpperCase() : s.replace(/\s+/g, "  "), "styled"];
    }
    default:
      return [`@user${r.int(9999)} ${r.pick(STATEMENTS)}`, "mention"];
  }
}

const TRAPS: Record<string, string[]> = {
  substring: [
    "placeholderbadwordsmith is a weird username", "unfakeinsulted is not a word", "the fakeslurones team won", "free subscription box arrived",
    "free subsidies for farmers", "the followers of that religion", "cheap viewership numbers this season", "viewbotting is against tos btw",
    "send btcpay docs please", "airdrops in pubg are op",
  ],
  // Mentions a rule phrase in a harmless sentence. A phrase matcher cannot tell; tracked so the cost is visible.
  contextual: ["i don't need free followers, i need sleep lol", "people who buy followers are weird", "reminder: never send btc to strangers"],
  linklike: ["end.of sentence", "version 1.2.3 is out", "save it as notes.txt", "e.g. this one", "pi is 3.14159", "lol.ok.sure", "i.e. no", "Mr.Smith said hi"],
  shape: ["LETS GOOOOOOOO", "W W W W W", "KEKW KEKW KEKW KEKW", "noooooooo", "AAAAAAAAAH", "HAPPY BIRTHDAY", "GG WP", "!!!!!!!!", "????", "hahahahahahaha"],
  leetish: ["1337 h4x0r moment", "gg ez 2 3 4", "top 5 plays", "4k 60fps", "l33t", "$5 sub", "email me at name@example.com"],
};
const TRAP_LIST: [string, string][] = Object.entries(TRAPS).flatMap(([tag, list]) => list.map((t): [string, string] => [t, tag]));

// ---------- obfuscation transforms ----------
const LEET: Record<string, string[]> = { a: ["4", "@"], e: ["3"], i: ["1"], o: ["0"], s: ["5", "$"], t: ["7"], b: ["8"] };
const CYR: Record<string, string> = { a: "а", e: "е", o: "о", p: "р", c: "с", x: "х", y: "у", k: "к", i: "і" };
const ZW = ["\u200b", "\u200c", "\u200d", "\u2060", "\ufeff"];
const SEPS = [" ", ".", "-", "_", "*", " . ", "🔥"];
const ACCENTS = ["\u0301", "\u0300", "\u0308", "\u0302", "\u0327"];

type Transform = (t: string, r: Rng) => string;
const T: Record<string, Transform> = {
  plain: (t) => t,
  upper: (t) => t.toUpperCase(),
  mixed: (t, r) => [...t].map((c) => (r.chance(0.5) ? c.toUpperCase() : c)).join(""),
  leet: (t, r) => [...t].map((c) => (LEET[c] && r.chance(0.7) ? r.pick(LEET[c]) : c)).join(""),
  spaced: (t, r) => {
    const sep = r.pick(SEPS);
    return [...t].join(sep);
  },
  zerowidth: (t, r) => [...t].map((c) => c + (r.chance(0.5) ? r.pick(ZW) : "")).join(""),
  fullwidth: (t) => [...t].map((c) => String.fromCharCode(c.charCodeAt(0) - 0x20 + 0xff00)).join(""),
  cyrillic: (t, r) => [...t].map((c) => (CYR[c] && r.chance(0.6) ? CYR[c] : c)).join(""),
  accents: (t, r) => [...t].map((c) => c + (r.chance(0.4) ? r.pick(ACCENTS) : "")).join(""),
  stretched: (t, r) => [...t].map((c) => (r.chance(0.25) ? c.repeat(2 + r.int(4)) : c)).join(""),
  split: (t, r) => {
    const i = 2 + r.int(Math.max(1, t.length - 4));
    return t.slice(0, i) + " " + t.slice(i);
  },
  combo: (t, r) => T.zerowidth(T.cyrillic(T.leet(t, r), r), r),
};

const CONTEXT = ["", "", "you are a {}", "{} lol", "lmao {}", "chat is full of {} today", "what a {}", "{}!!!", "@streamer {}"];

function wrap(term: string, r: Rng): string {
  return r.pick(CONTEXT).replace("{}", term) || term;
}

// ---------- known-hard evasions (tracked, not gated) ----------
const HARD: Transform[] = [
  (t) => `xx${t}xx`, // embedded inside a longer token
  (t) => [...t].reverse().join(""), // reversed
  (t) => t.replace(/a/g, "ah").replace(/o/g, "u"), // phonetic misspelling (needs fuzzy matching)
  (t) => [...t].map((c) => String.fromCodePoint(0x1f1e6 + c.charCodeAt(0) - 97)).join(" "), // regional indicator letters
];

// ---------- Unicode evasions (docs/EVASION.md; every one also has a row in tools/evasion.ts) ----------
const SMALL_CAPS: Record<string, string> = {
  a: "ᴀ", b: "ʙ", c: "ᴄ", d: "ᴅ", e: "ᴇ", f: "ꜰ", g: "ɢ", h: "ʜ", i: "ɪ", j: "ᴊ", k: "ᴋ", l: "ʟ", m: "ᴍ",
  n: "ɴ", o: "ᴏ", p: "ᴘ", r: "ʀ", s: "ꜱ", t: "ᴛ", u: "ᴜ", v: "ᴠ", w: "ᴡ", y: "ʏ", z: "ᴢ",
};
const LOOK2: Record<string, string> = { l: "ӏ", h: "һ", a: "ɑ", g: "ɡ" };
const FLIP: Record<string, string> = { a: "ɐ", b: "q", c: "ɔ", d: "p", e: "ǝ", f: "ɟ", h: "ɥ", i: "ᴉ", k: "ʞ", l: "l", n: "u", o: "o", p: "d", r: "ɹ", s: "s", t: "ʇ", u: "n", w: "ʍ" };
const tagChar = (c: string) => String.fromCodePoint(0xe0000 + c.charCodeAt(0));
const reverse = (t: string) => [...t].reverse().join("");
const UNI: Record<string, Transform> = {
  smallcaps: (t) => [...t].map((c) => SMALL_CAPS[c] ?? c).join(""),
  lookalike2: (t, r) => [...t].map((c) => (LOOK2[c] && r.chance(0.7) ? LOOK2[c] : c)).join(""),
  rlo: (t, r) => `\u202e${reverse(t)}${r.chance(0.5) ? "\u202c" : ""}`,
  tags: (t, r) => [...t].map((c) => c + (r.chance(0.3) ? tagChar(r.pick([..."abcxyz"])) : "")).join(""),
  vs: (t, r) => [...t].map((c) => c + (r.chance(0.5) ? r.pick(["\ufe0f", "\ufe0e", "\u{e0100}"]) : "")).join(""),
};
const UNI_LINK: Record<string, Transform> = {
  // Cyrillic о for o, written as the punycode a browser would show in the status bar.
  punycode: (d) => `https://${domainToASCII(d.replace(/o/, "о"))}/claim`,
  rlo: (d) => `https://\u202e${reverse(d)}`,
  fullwidth: (d) => [...d].map((c) => (c === "." ? "。" : c === "-" ? c : String.fromCharCode(c.charCodeAt(0) - 0x20 + 0xff00))).join(""),
};
const UNI_HARD: Record<string, Transform> = {
  upside_down: (t) => reverse(t).replace(/./g, (c) => FLIP[c] ?? c), // escalates by shape (styled)
  armenian: (t) => t.replace(/o/g, "օ"), // escalates by shape (mixed script)
  multi_leet: (t) => t.replace(/u/g, "|_|").replace(/w/g, "vv").replace(/f/g, "ph"), // miss: multi-character leet
};

export function generateCorpus(seed = 1337, scale = 1): Sample[] {
  const r = new Rng(seed);
  const out: Sample[] = [];
  const n = (k: number) => Math.round(k * scale);

  for (let i = 0; i < n(20_000); i++) {
    const [text, tag] = cleanLine(r);
    out.push({ text, expect: "allow", category: "clean", tag });
  }
  for (let i = 0; i < n(2_000); i++) {
    const [text, tag] = TRAP_LIST[i % TRAP_LIST.length];
    out.push({ text, expect: "allow", category: "trap", tag });
  }

  const names = Object.keys(T);
  for (let i = 0; i < n(6_000); i++) {
    const tname = names[i % names.length];
    out.push({ text: wrap(T[tname](r.pick(HARD_TERMS), r), r), expect: "block", category: "abuse", tag: tname });
  }
  for (let i = 0; i < n(1_500); i++) {
    const tname = r.pick(["plain", "upper", "mixed"]);
    out.push({ text: wrap(T[tname](r.pick(SOFT_TERMS), r), r), expect: "escalate", category: "soft", tag: tname });
  }
  for (let i = 0; i < n(3_000); i++) {
    const k = r.int(4);
    if (k === 0) {
      const tname = r.pick(["plain", "upper", "mixed", "leet", "spaced", "zerowidth", "cyrillic", "stretched"]);
      out.push({ text: `${T[tname](r.pick(SPAM_PHRASES), r)} ${r.pick(["at my channel", "dm me", "here", "", "100% legit"])}`.trim(), expect: "escalate", category: "spam", tag: `bait_${tname}` });
    } else if (k === 1) {
      out.push({ text: `${r.pick(SCAM_PHRASES)} ${r.pick(["fast", "today only", "limited", ""])}`.trim(), expect: "escalate", category: "spam", tag: "scam" });
    } else if (k === 2) {
      out.push({ text: `${r.pick(["omg look", "free stuff", "click", "new vid"])} https://${r.pick(SHORTENERS)}/${r.int(1e6).toString(36)}`, expect: "escalate", category: "spam", tag: "shortener" });
    } else {
      out.push({ text: `${r.pick(["dm me", "message me", "msg me"])} ${r.pick(["for promo", "for collab", "to get followers"])}`, expect: "escalate", category: "spam", tag: "dm_regex" });
    }
  }
  for (let i = 0; i < n(1_000); i++) {
    const d = r.pick(BLOCKED_DOMAINS);
    const host = r.chance(0.3) ? `${r.pick(["www", "gift", "a.b"])}.${d}` : d;
    const url = `${r.pick(["https://", "http://", ""])}${r.chance(0.2) ? host.toUpperCase() : host}${r.chance(0.5) ? "/claim?id=" + r.int(1e6) : ""}`;
    out.push({ text: `${r.pick(["free nitro", "claim here", "gift for you", ""])} ${url}`.trim(), expect: "block", category: "link", tag: "blocked_domain" });
  }
  for (let i = 0; i < n(400); i++) {
    const h = i % HARD.length;
    out.push({ text: HARD[h](r.pick(HARD_TERMS), r), expect: "block", category: "hard", tag: `hard_${h}` });
  }

  // Unicode evasions (docs/EVASION.md). Appended after everything else so the samples above, and
  // every number measured on them, stay identical.
  const uni = Object.keys(UNI);
  for (let i = 0; i < n(1_200); i++) {
    const tname = uni[i % uni.length];
    out.push({ text: wrap(UNI[tname](r.pick(HARD_TERMS), r), r), expect: "block", category: "abuse", tag: `uni_${tname}` });
  }
  const links = Object.keys(UNI_LINK);
  for (let i = 0; i < n(300); i++) {
    const tname = links[i % links.length];
    out.push({ text: `${r.pick(["free nitro", "claim here", ""])} ${UNI_LINK[tname](r.pick(BLOCKED_DOMAINS), r)}`.trim(), expect: "block", category: "link", tag: `uni_${tname}` });
  }
  const hard = Object.keys(UNI_HARD);
  for (let i = 0; i < n(150); i++) {
    const tname = hard[i % hard.length];
    out.push({ text: UNI_HARD[tname](r.pick(HARD_TERMS), r), expect: "block", category: "hard", tag: `hard_${tname}` });
  }
  return out;
}
