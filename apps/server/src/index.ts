// Long-lived process: streams market data to the browser, runs the fill engine
// and (from phase 3) the strategy engine. Needs a server host, not serverless.
import cors from "@fastify/cors";
import websocket from "@fastify/websocket";
import Fastify from "fastify";
import { AlpacaProvider } from "./market-data/alpaca";

const port = Number(process.env.SERVER_PORT ?? 4000);
const app = Fastify({ logger: true });

await app.register(cors, { origin: process.env.BETTER_AUTH_URL ?? "http://localhost:3000" });
await app.register(websocket);

const provider = AlpacaProvider.fromEnv();

app.get("/health", async () => ({ ok: true, marketData: provider ? "alpaca" : "not configured" }));

app.get<{ Params: { symbol: string }; Querystring: { timeframe?: "1Min" | "1Day"; days?: string } }>(
  "/bars/:symbol",
  async (req, reply) => {
    if (!provider) return reply.code(503).send({ error: "Alpaca keys are not set in .env" });
    const days = Number(req.query.days ?? 120);
    const to = new Date();
    const from = new Date(to.getTime() - days * 86_400_000);
    return provider.getBars(req.params.symbol.toUpperCase(), req.query.timeframe ?? "1Day", from, to);
  },
);

// Quote stream for the browser. TODO(phase 1): fan out Alpaca's WebSocket feed here.
app.get("/stream", { websocket: true }, (socket) => {
  socket.send(JSON.stringify({ type: "hello", message: "quote stream not wired up yet" }));
});

await app.listen({ port, host: "0.0.0.0" });
