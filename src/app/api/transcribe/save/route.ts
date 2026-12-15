import { createClient } from "@/lib/supabase/server";
import {
  normalizeStructuredTranscription,
  normalizeTranscriptionText,
} from "@/lib/transcription-format";
import { privateJson } from "@/lib/api-response";

export async function POST(request: Request) {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return privateJson({ error: "Unauthorized" }, { status: 401 });
  }

  let body: {
    text: string;
    durationSeconds: number;
    creditsUsed: number;
    isPartial: boolean;
    hasTimestamps?: boolean;
    isConversation?: boolean;
    /** Set when a partial run was continued: that transcript is updated instead of adding a second one. */
    transcriptionId?: string;
  };
  try {
    body = await request.json();
  } catch {
    return privateJson({ error: "Invalid request body" }, { status: 400 });
  }

  const { text, durationSeconds, creditsUsed, isPartial } = body;
  const hasTimestamps = body.hasTimestamps === true;
  const isConversation = body.isConversation === true;
  const normalizedText =
    hasTimestamps || isConversation
      ? normalizeStructuredTranscription(text)
      : normalizeTranscriptionText(text);

  if (!normalizedText) {
    return privateJson(
      { error: "Missing transcription text" },
      { status: 400 }
    );
  }

  if (typeof body.transcriptionId === "string") {
    const { data: updated, error: updateError } = await supabase
      .from("transcriptions")
      .update({ transcription_text: normalizedText, credits_used: creditsUsed, is_partial: isPartial })
      .eq("id", body.transcriptionId)
      .eq("user_id", user.id)
      .eq("is_deleted", false)
      .select("id")
      .maybeSingle();
    if (updated) return privateJson({ transcriptionId: updated.id });
    // Deleted meanwhile, or the update failed: the text is paid for, so save it as a new transcript.
    if (updateError) console.error("Failed to update partial transcription:", updateError);
  }

  const { data, error } = await supabase
    .from("transcriptions")
    .insert({
      user_id: user.id,
      transcription_text: normalizedText,
      audio_duration_seconds: Math.round(durationSeconds),
      credits_used: creditsUsed,
      is_partial: isPartial,
      has_timestamps: hasTimestamps,
      is_conversation: isConversation,
    })
    .select("id")
    .single();

  if (error) {
    console.error("Failed to save transcription:", error);
    return privateJson(
      { error: "Failed to save transcription" },
      { status: 500 }
    );
  }

  return privateJson({ transcriptionId: data.id });
}
