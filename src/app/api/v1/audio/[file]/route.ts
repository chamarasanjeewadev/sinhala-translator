import { audioKey, audioStore } from "@/lib/api/tts-core";
import { reportError } from "@/lib/report-error";

// Serves audio made by the MCP text_to_speech tool. The random id in the link is the only access
// control (like a signed URL); KV deletes the file 24 hours after it was made.
const ID = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.wav$/;
const noStore = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" };

export async function GET(_request: Request, { params }: { params: Promise<{ file: string }> }) {
  const id = ID.exec((await params).file)?.[1];
  const store = audioStore();
  let wav: ArrayBuffer | null = null;
  if (id && store) {
    try {
      wav = await store.get(audioKey(id), "arrayBuffer");
    } catch (err) {
      reportError(err, { route: "api/v1/audio" });
      return new Response("Audio is temporarily unavailable. Please retry.", { status: 503, headers: noStore });
    }
  }
  if (!id || !wav) return new Response("Audio not found or the link has expired.", { status: 404, headers: noStore });

  return new Response(wav, {
    headers: {
      "Content-Type": "audio/wav",
      "Content-Disposition": `inline; filename="helavoice-${id.slice(0, 8)}.wav"`,
      "Cache-Control": "private, max-age=3600",
      "X-Robots-Tag": "noindex",
    },
  });
}
