// Browser recipe: moderate text in the page before it is sent (a chat box, a comment form, an
// overlay). Uses `castmod/web`, which has no Node-only imports, so any bundler (Vite, esbuild,
// webpack) or a plain import map can load it. index.html next to this file wires it to a form.
//
// Tested in Node in test/web.test.ts (same module, same verdicts).
import { Cast } from "castmod/web";

// #region filter
/** Returns check(text) -> { verdict, reasons, hint } for a chat input. */
export function createChatFilter({ cast = new Cast(), channelId = "web" } = {}) {
  const hints = {
    allow: "",
    escalate: "This message will be reviewed before it appears.",
    block: "This message can't be sent.",
  };
  return (text, userId = "me") => {
    const { verdict, reasons } = cast.check({ text, userId, channelId, timestamp: Date.now() });
    return { verdict, reasons, hint: hints[verdict] };
  };
}
// #endregion
