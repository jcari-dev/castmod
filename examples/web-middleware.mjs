// Express- and Fastify-style middleware: check user-submitted text (chat posts, comments,
// usernames) before your route handler runs. No framework dependency: these are plain functions.
//
// Run it for real:
//   npm i express
//   node examples/web-middleware.mjs            # POST http://127.0.0.1:3000/chat {"text": "..."}
//
// Tested without express or fastify in test/examples.test.ts.
import { pathToFileURL } from "node:url";
import { Cast } from "castmod";

// #region express
/**
 * Express / Connect middleware. Reads req.body[field] (use express.json() first).
 * block -> 422 with the reasons; escalate -> continues, with req.cast set so the handler can
 * queue it for review; allow -> continues.
 */
export function castMiddleware({ cast = new Cast(), field = "text" } = {}) {
  return (req, res, next) => {
    const text = req.body?.[field];
    if (typeof text !== "string") return next();
    const result = cast.check({ text, userId: req.user?.id ?? req.ip, channelId: req.body.channelId, timestamp: Date.now() });
    req.cast = result;
    if (result.verdict === "block") return res.status(422).json({ error: "message blocked", reasons: result.reasons });
    next();
  };
}
// #endregion

// #region fastify
/** Fastify preHandler hook: fastify.addHook("preHandler", castHook()). Same verdict handling. */
export function castHook({ cast = new Cast(), field = "text" } = {}) {
  return async (request, reply) => {
    const text = request.body?.[field];
    if (typeof text !== "string") return;
    const result = cast.check({ text, userId: request.user?.id ?? request.ip, channelId: request.body.channelId, timestamp: Date.now() });
    request.cast = result;
    if (result.verdict === "block") return reply.code(422).send({ error: "message blocked", reasons: result.reasons });
  };
}
// #endregion

async function main() {
  const { default: express } = await import("express");
  const app = express();
  app.use(express.json());
  app.post("/chat", castMiddleware(), (req, res) => {
    if (req.cast.verdict === "escalate") console.log("review:", req.body.text, req.cast.reasons);
    res.json({ posted: true, verdict: req.cast.verdict });
  });
  app.listen(3000, "127.0.0.1");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
