"use client";

import { encodeWav } from "@/lib/audio-utils";

const REPLICATION_SAMPLE_RATE = 24000; // what Gemini voice replication recommends

/** Decode a recorded clip (webm/mp4/…) and re-encode as 24 kHz mono 16-bit WAV. */
export async function toReplicationWav(clip: Blob): Promise<{ wav: Blob; seconds: number }> {
  const ctx = new AudioContext();
  let decoded: AudioBuffer;
  try {
    decoded = await ctx.decodeAudioData(await clip.arrayBuffer());
  } finally {
    void ctx.close();
  }
  const offline = new OfflineAudioContext(1, Math.ceil(decoded.duration * REPLICATION_SAMPLE_RATE), REPLICATION_SAMPLE_RATE);
  const src = offline.createBufferSource();
  src.buffer = decoded;
  src.connect(offline.destination); // mono destination down-mixes stereo for us
  src.start();
  const rendered = await offline.startRendering();
  return { wav: encodeWav(rendered), seconds: rendered.duration };
}
