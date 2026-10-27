// The 30-second quickstart from the README, as a file you can run:
//   npm run build && node examples/quickstart.mjs
// (Inside this repo "castmod" resolves to the local build. In your app: npm i castmod)
import { pathToFileURL } from "node:url";
import { Cast, defaultRules } from "castmod";

const cast = new Cast({ rules: defaultRules }); // placeholder abuse terms: load your own lists

const chat = [
  "hello chat!", //                          clean                      -> allow
  "FR33 f.o.l.l.o.w.e.r.s", //               risky phrase, obfuscated   -> escalate (ask your AI)
  "p l a c e h o l d e r b a d w o r d", //  banned term, spaced out    -> block
];

// Pass the platform's timestamps: same messages in, same verdicts out, on every machine.
const t0 = Date.UTC(2026, 0, 1);
export const results = chat.map((text, i) => cast.check({ text, userId: `u${i}`, channelId: "demo", timestamp: t0 + i * 1000 }));

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  for (const [i, r] of results.entries()) console.log(r.verdict.padEnd(8), JSON.stringify(chat[i]), r.reasons.join(", "));
}
