import { useEffect, useState } from "react";
import { Radio, ShieldCheck } from "lucide-react";
import { fetchBeaconLight, type BeaconLight } from "../lib/primus";

interface BeaconCardProps {
  /** Applies the attested beacon seed to the current mix's phrase generator. */
  onApplySeed: (seed: number) => void;
}

/**
 * "Beacon remix" — fetches the server's Primus zkTLS attestation of today's
 * drand randomness round and lets the player grow a phrase from the derived
 * seed. Verification happens server-side; this card only displays the result.
 */
export function BeaconCard({ onApplySeed }: BeaconCardProps) {
  const [beacon, setBeacon] = useState<BeaconLight | null>(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        setLoading(true);
        const next = await fetchBeaconLight();
        if (!cancelled) setBeacon(next);
      } catch {
        if (!cancelled) setFailed(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  if (loading) {
    return (
      <section className="card beacon-card" aria-labelledby="beacon-heading">
        <div className="card-head">
          <div>
            <p className="eyebrow">Primus zkTLS</p>
            <h2 id="beacon-heading" className="card-title">
              Beacon remix
            </h2>
          </div>
          <Radio size={18} className="card-icon" aria-hidden="true" />
        </div>
        <p className="card-note">Attesting today&rsquo;s drand randomness beacon&hellip;</p>
      </section>
    );
  }

  if (failed || !beacon) {
    return (
      <section className="card beacon-card" aria-labelledby="beacon-heading">
        <div className="card-head">
          <div>
            <p className="eyebrow">Primus zkTLS</p>
            <h2 id="beacon-heading" className="card-title">
              Beacon remix
            </h2>
          </div>
          <Radio size={18} className="card-icon" aria-hidden="true" />
        </div>
        <p className="card-note">
          Beacon unavailable right now. The rest of Lilt still works offline.
        </p>
      </section>
    );
  }

  const valid =
    beacon.verification && (beacon.verification as { valid?: boolean }).valid === true;
  const seedLabel = `#${String(beacon.seed).padStart(4, "0")}`;

  return (
    <section className="card beacon-card" aria-labelledby="beacon-heading">
      <div className="card-head">
        <div>
          <p className="eyebrow">Primus zkTLS</p>
          <h2 id="beacon-heading" className="card-title">
            Beacon remix
          </h2>
        </div>
        <Radio size={18} className="card-icon" aria-hidden="true" />
      </div>

      <div className="beacon-grid">
        <div className="beacon-stat">
          <span className="field-label">Drand round</span>
          <span className="beacon-value">{beacon.round ?? "—"}</span>
        </div>
        <div className="beacon-stat">
          <span className="field-label">Derived seed</span>
          <span className="beacon-value beacon-seed">{seedLabel}</span>
        </div>
      </div>

      <div className="beacon-rows">
        <div className="beacon-row">
          <span className="field-label">Attestor</span>
          <span className="beacon-mono" title={beacon.attestorAddress}>
            {beacon.attestorAddress.slice(0, 6)}&hellip;{beacon.attestorAddress.slice(-4)}
          </span>
        </div>
        <div className="beacon-row">
          <span className="field-label">Mode</span>
          <span className={`beacon-badge${valid ? " is-ok" : ""}`} title={beacon.modeLabel}>
            {valid ? (
              <>
                <ShieldCheck size={13} aria-hidden="true" />{" "}
                {beacon.mode === "primus-network" ? "Primus Network" : "Local demo attestor"}
              </>
            ) : (
              "Verifying…"
            )}
          </span>
        </div>
      </div>

      <p className="card-note">
        The server attests drand&rsquo;s public randomness and derives this seed. Because the
        random value is signed over by Primus zkTLS, the phrase you hear is provably the
        one the beacon produced.
      </p>

      <button
        type="button"
        className="download-btn beacon-apply"
        onClick={() => onApplySeed(beacon.seed)}
        disabled={!valid || beacon.seed == null}
        title={valid ? "Grow a phrase from this attested seed" : "Waiting for a valid attestation"}
      >
        <ShuffleIcon /> Apply beacon seed {seedLabel}
      </button>
    </section>
  );
}

function ShuffleIcon() {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M16 3h5v5" />
      <path d="M4 20 21 3" />
      <path d="M21 16v5h-5" />
      <path d="m15 15 6 6" />
      <path d="m4 4 5 5" />
    </svg>
  );
}
