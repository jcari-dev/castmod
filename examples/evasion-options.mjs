// Catching disguised words: what castmod folds for you, and the two opt-in options for the rest.
//   npm run build && node examples/evasion-options.mjs
// (Inside this repo "castmod" resolves to the local build. In your app: npm i castmod)
// Abuse terms are placeholders. Every case below is also a row in docs/EVASION.md.
import { pathToFileURL } from "node:url";
import { Cast } from "castmod";

// #region rules
const rules = [
  {
    id: "abuse.hard",
    kind: "phrase",
    severity: "block",
    patterns: ["placeholderbadword"],
    forms: ["normalized", "compact"], // also match spaced-out, dotted and leetspeak spellings
    embedded: "escalate", // the term inside a longer word ("xxplaceholderbadwordxx", plurals): ask the AI
    reversed: "escalate", // the term spelled backwards ("drowdabredlohecalp"): ask the AI
  },
  // Lookalikes of a trusted domain are a different domain: castmod escalates them, never trusts them.
  { id: "link.trusted", kind: "domain", severity: "allow", domains: ["youtube.com"] },
];
// #endregion rules

const cast = new Cast({ rules, rate: false, repeat: false });

export const cases = [
  ["p l 4 c e h 0 l d e r b a d w o r d", "block"], //   spacing and leet: folded, so the rule's own verdict
  ["ᴘʟᴀᴄᴇʜᴏʟᴅᴇʀʙᴀᴅᴡᴏʀᴅ", "block"], //                     small caps: folded
  ["\u202edrowdabredlohecalp", "block"], //                 stored backwards, shown forwards (U+202E): castmod matches what viewers see
  ["xxplaceholderbadwordxx", "escalate"], //                inside a longer word: escalated because of embedded
  ["drowdabredlohecalp", "escalate"], //                    backwards: escalated because of reversed
  ["placehօlderbadword", "escalate"], //                    an Armenian letter in a Latin word: escalated by shape (mixed script)
  ["https://yоutube.com/watch", "escalate"], //            a lookalike of a trusted domain: escalated as link.homograph
];

export const results = cases.map(([text]) => cast.check({ text }));

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  for (const [i, r] of results.entries()) console.log(r.verdict.padEnd(8), JSON.stringify(cases[i][0]), r.reasons.join(", "));
}
