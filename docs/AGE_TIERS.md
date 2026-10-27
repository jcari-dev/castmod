# Choosing an age-tier preset

**What you'll get:** how to pick the audience preset that fits your chat (`kids-u9`, `kids-u13`, `teen`, `general` or `floor`), what each one changes, and what it doesn't do for you. This is a how-to guide (Diátaxis).

> **Status:** the age-tier presets (`ageTiers` in `src/presets.ts`) are in progress. The table below describes the plan as of Oct 26, 2026. The code here is a type signature until it lands, so check [RULES.md](RULES.md) and [POLICY.md](POLICY.md) for the final API.

> **What a preset is not.** A preset is a starting configuration, modelled on public guidance. It isn't a rating, a certification or a promise that a chat is suitable for an age group. No library can make a platform compliant with COPPA, the UK Online Safety Act or the EU Digital Services Act; those duties belong to the operator. cast is designed to *support* them, as one layer next to human moderators, your AI tier and your platform's own controls ([safety-standards.html](safety-standards.html)).

## 1. Pick the tier for your audience

| preset | audience | what it does | modelled on (guidance, not endorsement) |
|---|---|---|---|
| `kids-u9` | under 9 | the strictest free-text setting. Profanity, insults, sexual content, self-harm, grooming patterns, personal information and links all block. COPPA delete-before-posting mode on. | ESRB E / PEGI 3 language; Xbox "Friendly". For this age, chat off or preset phrases is usually better than any filter. |
| `kids-u13` | 9 to 12 | like `kids-u9`, but mild language is only logged. Personal information blocks (COPPA mode). | ESRB E10+ / PEGI 7–12 language; COPPA 16 CFR 312.2 delete-before-posting |
| `teen` | 13 to 17 | strong language and insults escalate; hate, sexual content, self-harm and grooming block; personal information escalates | MPA PG-13 language guidance and ESRB T, adapted from whole works to single messages |
| `general` | 18 and over | adult language allowed; hate, grooming, illegal content and malicious links still block | Xbox "Mature", PEGI 16 language |
| `floor` | opt-in adult spaces | only the floor: grooming patterns, illegal content and known-bad links block; threats and self-harm escalate | the brand-safety "floor" idea; the DSA categories "Protection of minors" and "Scams and/or fraud" |

The rating names in the last column describe the public guidance each tier's word-level choices were modelled on. They aren't endorsements: no rating body has reviewed cast, and film and game ratings explicitly don't cover user chat.

## 2. Apply it

Expected shape, once the presets land:

```ts signature
import { Cast, ageTiers } from "castmod";
const tier = ageTiers["kids-u13"];
// tier.strictness, tier.categories (per-category block / escalate / log / off), tier.packs,
// tier.unknownLinks, tier.coppa: applied through the policy layer, see docs/POLICY.md
```

Every tier works with **your** private word lists. The repository ships placeholders only ([RULES.md](RULES.md)).

## 3. Keep the layers that a preset can't replace

- **Humans review escalations.** Every tier escalates something, and in the kids tiers self-harm, grooming and threat signals are also flagged for human review.
- **Platform controls:** age assurance, chat-off defaults for the youngest users, friends-only chat, reporting and blocking. Precedents: Roblox, Xbox and Discord ([safety-standards.html](safety-standards.html) §5).
- **Your AI tier,** for context and intent ([INTEGRATIONS.md](INTEGRATIONS.md#ai-cascade)).
- **Notice and appeal** for users whose messages are removed ([POLICY.md](POLICY.md); Santa Clara Principles in [RATIONALE.md](RATIONALE.md) §8).
- **Your own legal review** of what your obligations are.

## 4. Check it on your own chat before going live

Replay logs from your community with the tier's config. Read what would block or escalate, and adjust with allow overrides. The [FAQ](FAQ.md#it-flagged-something-it-shouldnt-have-how-do-i-fix-that) explains how. Pay particular attention to counter-speech and reclaimed words ([LIMITATIONS.md](LIMITATIONS.md) §5).

## Next steps

- [FAQ: Is cast PG-13 or COPPA compliant?](FAQ.md#is-cast-pg-13-or-coppa-compliant)
- [POLICY.md](POLICY.md): what may block and what escalates, and the appeal path.
- [TRANSPARENCY.md](TRANSPARENCY.md): measured results and their gaps.
