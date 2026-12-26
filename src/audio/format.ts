/**
 * Small pure helpers shared by the recording UI and its tests.
 */

export const RECORDING_MIME_CANDIDATES: readonly string[] = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/ogg;codecs=opus",
  "audio/mp4",
];

/** Pick the first supported container/codec, or null when none can be recorded. */
export function pickRecordingMime(supported: (mime: string) => boolean): string | null {
  for (const mime of RECORDING_MIME_CANDIDATES) {
    try {
      if (supported(mime)) return mime;
    } catch {
      // A throwing predicate just means "not supported".
    }
  }
  return null;
}

export function extensionForMime(mime: string): string {
  const lower = (mime || "").toLowerCase();
  if (lower.includes("webm")) return "webm";
  if (lower.includes("ogg")) return "ogg";
  if (lower.includes("mp4") || lower.includes("m4a")) return "m4a";
  if (lower.includes("wav")) return "wav";
  return "webm";
}

/** "0:07", "1:05" — whole seconds, clamped at zero. */
export function formatDuration(totalSeconds: number): string {
  const safe = Number.isFinite(totalSeconds) && totalSeconds > 0 ? Math.floor(totalSeconds) : 0;
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kilobytes = bytes / 1024;
  if (kilobytes < 1024) return `${kilobytes < 10 ? kilobytes.toFixed(1) : Math.round(kilobytes)} KB`;
  return `${(kilobytes / 1024).toFixed(1)} MB`;
}

/** e.g. "lilt-dawn-20261224-133501.webm" */
export function recordingFilename(presetId: string, mime: string, date: Date = new Date()): string {
  const safeId = (presetId || "").replace(/[^a-z0-9-]/gi, "").toLowerCase() || "mix";
  const pad = (value: number) => String(value).padStart(2, "0");
  const stamp =
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}` +
    `-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
  return `lilt-${safeId}-${stamp}.${extensionForMime(mime)}`;
}
