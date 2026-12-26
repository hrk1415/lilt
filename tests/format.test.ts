import { describe, expect, it } from "vitest";
import {
  RECORDING_MIME_CANDIDATES,
  extensionForMime,
  formatBytes,
  formatDuration,
  pickRecordingMime,
  recordingFilename,
} from "../src/audio/format";

describe("pickRecordingMime", () => {
  it("prefers opus webm when everything is supported", () => {
    expect(pickRecordingMime(() => true)).toBe("audio/webm;codecs=opus");
  });

  it("falls through the candidate list in order", () => {
    expect(pickRecordingMime((mime) => mime === "audio/webm")).toBe("audio/webm");
    expect(pickRecordingMime((mime) => mime === "audio/ogg;codecs=opus")).toBe("audio/ogg;codecs=opus");
    expect(pickRecordingMime((mime) => mime === "audio/mp4")).toBe("audio/mp4");
  });

  it("returns null when nothing is supported", () => {
    expect(pickRecordingMime(() => false)).toBeNull();
  });

  it("survives a predicate that throws", () => {
    const supported = (mime: string) => {
      if (mime.startsWith("audio/webm")) throw new Error("nope");
      return mime === "audio/mp4";
    };
    expect(pickRecordingMime(supported)).toBe("audio/mp4");
    expect(pickRecordingMime(() => {
      throw new Error("always");
    })).toBeNull();
  });

  it("lists only audio containers", () => {
    expect(RECORDING_MIME_CANDIDATES.length).toBeGreaterThanOrEqual(3);
    for (const mime of RECORDING_MIME_CANDIDATES) expect(mime.startsWith("audio/")).toBe(true);
  });
});

describe("extensionForMime", () => {
  it("maps containers to file extensions", () => {
    expect(extensionForMime("audio/webm;codecs=opus")).toBe("webm");
    expect(extensionForMime("audio/webm")).toBe("webm");
    expect(extensionForMime("audio/ogg;codecs=opus")).toBe("ogg");
    expect(extensionForMime("audio/mp4")).toBe("m4a");
    expect(extensionForMime("AUDIO/WAV")).toBe("wav");
  });

  it("defaults to webm for unknown or empty types", () => {
    expect(extensionForMime("")).toBe("webm");
    expect(extensionForMime("audio/x-mystery")).toBe("webm");
  });
});

describe("formatDuration", () => {
  it("formats whole seconds as m:ss", () => {
    expect(formatDuration(0)).toBe("0:00");
    expect(formatDuration(7)).toBe("0:07");
    expect(formatDuration(59.9)).toBe("0:59");
    expect(formatDuration(60)).toBe("1:00");
    expect(formatDuration(65)).toBe("1:05");
    expect(formatDuration(600)).toBe("10:00");
  });

  it("clamps nonsense to zero", () => {
    expect(formatDuration(-3)).toBe("0:00");
    expect(formatDuration(Number.NaN)).toBe("0:00");
    expect(formatDuration(Number.POSITIVE_INFINITY)).toBe("0:00");
  });
});

describe("formatBytes", () => {
  it("formats bytes, kilobytes and megabytes", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(970)).toBe("970 B");
    expect(formatBytes(1024)).toBe("1.0 KB");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(9999)).toBe("9.8 KB");
    expect(formatBytes(10240)).toBe("10 KB");
    expect(formatBytes(512000)).toBe("500 KB");
    expect(formatBytes(1048576)).toBe("1.0 MB");
    expect(formatBytes(1572864)).toBe("1.5 MB");
  });

  it("handles empty or broken sizes", () => {
    expect(formatBytes(0)).toBe("0 KB");
    expect(formatBytes(-10)).toBe("0 KB");
    expect(formatBytes(Number.NaN)).toBe("0 KB");
  });
});

describe("recordingFilename", () => {
  const date = new Date(2026, 11, 24, 13, 5, 1);

  it("builds a timestamped name from the preset and container", () => {
    expect(recordingFilename("dawn", "audio/webm;codecs=opus", date)).toBe("lilt-dawn-20261224-130501.webm");
    expect(recordingFilename("tide", "audio/mp4", date)).toBe("lilt-tide-20261224-130501.m4a");
    expect(recordingFilename("nebula", "audio/ogg;codecs=opus", date)).toBe(
      "lilt-nebula-20261224-130501.ogg",
    );
  });

  it("sanitises preset ids and falls back to 'mix'", () => {
    expect(recordingFilename("My Mix!!", "audio/webm", date)).toBe("lilt-mymix-20261224-130501.webm");
    expect(recordingFilename("", "audio/webm", date)).toBe("lilt-mix-20261224-130501.webm");
    expect(recordingFilename("../../etc", "audio/webm", date)).toBe("lilt-etc-20261224-130501.webm");
  });
});
