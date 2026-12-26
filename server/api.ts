/** Pure Node.js HTTP handler for Lilt's Primus zkTLS API. Mounted on `/api`.
 *
 * Endpoints:
 *   GET /api/primus/status        -> attestor mode & configuration
 *   GET /api/primus/beacon        -> today's "Beacon remix" attestation (drand randomness → phrase seed)
 *
 * The attestation itself is created and verified server-side; the browser only
 * displays the result and uses the derived seed to generate fresh ambient music.
 */
import { createHash } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createPrimusServiceFromEnv, PrimusService, type AttestOutcome } from "./primus";

/** Number of seed values the beacon derivation can land on (0..8999). */
export const BEAT_COUNT = 9000;

export function beaconSeedFromRandomness(randomnessHex: string): number {
  const hex = String(randomnessHex).replace(/^0x/, "");
  if (!/^[0-9a-fA-F]+$/.test(hex) || hex.length === 0) return 0;
  return Number(BigInt(`0x${hex}`) % BigInt(BEAT_COUNT));
}

export interface BeaconCache {
  date: string;
  round: string | null;
  randomness: string | null;
  seed: number;
  attestation: unknown;
  verification: unknown;
  mode: "primus-network" | "local";
  modeLabel: string;
  attestorAddress: string;
  fallbackReason: string | null;
  createdAt: string;
}

export interface PrimusApiHandlerOptions {
  primus?: PrimusService;
  drandUrl?: string;
  cacheFile?: string;
  now?: () => number;
}

export interface PrimusApiHandler {
  (req: IncomingMessage, res: ServerResponse): Promise<void>;
  close(): Promise<void>;
}

export function createPrimusApiHandler(options: PrimusApiHandlerOptions = {}): PrimusApiHandler {
  const primus = options.primus ?? createPrimusServiceFromEnv("lilt");
  const drandUrl = options.drandUrl ?? "https://api.drand.sh/public/latest";
  const now = options.now ?? (() => Date.now());

  async function buildBeacon(): Promise<BeaconCache> {
    const recipient = "0x00000000000000000000000000000000000000aa";
    const outcome: AttestOutcome = await primus.attest({
      request: { url: drandUrl, method: "GET", headers: { accept: "application/json" } },
      resolves: [
        { keyName: "round", parseType: "json", parsePath: "$.round" },
        { keyName: "randomness", parseType: "json", parsePath: "$.randomness" },
      ],
      conditions: [[{ field: "round", op: "!=", value: "" }]],
      recipient,
      additionParams: { app: "lilt", purpose: "beacon-remix" },
    });

    const data = (() => {
      try {
        return JSON.parse(String(outcome.attestation.data ?? "{}"));
      } catch {
        return {};
      }
    })();
    const round = data.round ?? null;
    const randomness = data.randomness ?? null;
    const seed = randomness != null ? beaconSeedFromRandomness(String(randomness)) : 0;

    return {
      date: new Date(now()).toISOString().slice(0, 10),
      round,
      randomness,
      seed,
      attestation: outcome.attestation,
      verification: outcome.verification,
      mode: outcome.mode,
      modeLabel: outcome.modeLabel,
      attestorAddress: outcome.attestorAddress,
      fallbackReason: outcome.fallbackReason,
      createdAt: new Date(now()).toISOString(),
    };
  }

  function sendJson(res: ServerResponse, status: number, body: unknown): void {
    const payload = JSON.stringify(body);
    res.writeHead(status, {
      "content-type": "application/json; charset=utf-8",
      "content-length": String(Buffer.byteLength(payload, "utf8")),
      "cache-control": "no-store",
    });
    res.end(payload);
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = req.url ?? "";
    const pathname = url.split("?", 1)[0];

    if (pathname === "/api/primus/status") {
      if (req.method !== "GET") {
        sendJson(res, 405, { error: { code: "method_not_allowed", message: "Use GET." } });
        return;
      }
      sendJson(res, 200, primus.status());
      return;
    }

    if (pathname === "/api/primus/beacon") {
      if (req.method !== "GET") {
        sendJson(res, 405, { error: { code: "method_not_allowed", message: "Use GET." } });
        return;
      }
      try {
        const beacon = await buildBeacon();
        sendJson(res, 200, {
          ok: true,
          date: beacon.date,
          round: beacon.round,
          randomness: beacon.randomness,
          seed: beacon.seed,
          attestation: beacon.attestation,
          verification: beacon.verification,
          mode: beacon.mode,
          modeLabel: beacon.modeLabel,
          attestorAddress: beacon.attestorAddress,
          fallbackReason: beacon.fallbackReason,
          cached: beacon.createdAt,
        });
      } catch (error) {
        sendJson(res, 502, {
          error: {
            code: "attestation_failed",
            message: error instanceof Error ? error.message : "The beacon attestation could not be created.",
          },
        });
      }
      return;
    }

    if (pathname === "/api/primus/seed-proof") {
      if (req.method !== "GET") {
        sendJson(res, 405, { error: { code: "method_not_allowed", message: "Use GET." } });
        return;
      }
      try {
        const beacon = await buildBeacon();
        const seedFingerprint = createHash("sha256")
          .update(JSON.stringify({ round: beacon.round, randomness: beacon.randomness, seed: beacon.seed }))
          .digest("hex");
        sendJson(res, 200, {
          ok: true,
          algoMode: primus.algoMode,
          attMode: primus.attMode,
          seed: beacon.seed,
          round: beacon.round,
          seedFingerprint: `0x${seedFingerprint}`,
          attestation: beacon.attestation,
          verification: beacon.verification,
        });
      } catch (error) {
        sendJson(res, 502, {
          error: {
            code: "attestation_failed",
            message: error instanceof Error ? error.message : "The seed proof could not be created.",
          },
        });
      }
      return;
    }

    sendJson(res, 404, { error: { code: "not_found", message: "Unknown Primus API endpoint." } });
  }

  return Object.assign(handle, {
    close: async () => {
      await primus.close();
    },
  });
}

export function createPrimusServer(options: PrimusApiHandlerOptions = {}): ReturnType<typeof createServer> {
  const handle = createPrimusApiHandler(options);
  return createServer((req, res) => {
    void handle(req, res).catch(() => {
      if (!res.writableEnded) {
        res.writeHead(500, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { code: "internal_error", message: "Internal server error." } }));
      }
    });
  });
}