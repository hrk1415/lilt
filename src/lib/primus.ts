/** Client-side access to Lilt's Primus zkTLS API.
 *
 * All attestation creation and verification happens server-side; the browser
 * fetches the already-verified result and uses the derived seed to generate
 * fresh ambient music.
 */
export interface PrimusStatus {
  scope: string;
  networkConfigured: boolean;
  strict: boolean;
  algoMode: "auto" | "native" | "wasm";
  localAttestorAddress: string;
  padoAddress: string;
  padoTestAddress: string;
  fallbackReason: string | null;
}

export interface BeaconLight {
  ok: boolean;
  date: string;
  round: string | null;
  randomness: string | null;
  seed: number;
  attestation: unknown;
  verification: { valid?: boolean };
  mode: "primus-network" | "local";
  modeLabel: string;
  attestorAddress: string;
  fallbackReason: string | null;
  cached: string;
}

async function requestJson(pathname: string): Promise<unknown> {
  const response = await fetch(pathname, { headers: { Accept: "application/json" } });
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new Error(`Primus API ${pathname} returned HTTP ${response.status}${text ? ": " + text : ""}`);
  }
  return response.json();
}

export async function fetchPrimusStatus(): Promise<PrimusStatus> {
  return (await requestJson("/api/primus/status")) as PrimusStatus;
}

export async function fetchBeaconLight(): Promise<BeaconLight> {
  return (await requestJson("/api/primus/beacon")) as BeaconLight;
}
