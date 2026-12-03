import { createClient } from "@/lib/supabase/server";
import { privateJson } from "@/lib/api-response";
import { notifyOwner } from "@/lib/telegram";

export async function POST(request: Request) {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return privateJson({ error: "Unauthorized" }, { status: 401 });
  }

  let body: {
    transcriptionId?: string;
    rating?: number;
    feedback?: string;
    wouldRecommend?: boolean;
    notRecommendReason?: string | null;
    /** Optional problem report ("something went wrong") we follow up on. */
    issue?: string | null;
  };

  try {
    body = await request.json();
  } catch {
    return privateJson({ error: "Invalid request body" }, { status: 400 });
  }

  const {
    transcriptionId,
    rating,
    feedback = "",
    wouldRecommend,
    notRecommendReason = null,
    issue = null,
  } = body;

  if (issue != null && typeof issue !== "string") {
    return privateJson({ error: "Invalid issue" }, { status: 400 });
  }
  const issueText = issue?.trim().slice(0, 2000) || null;

  if (!transcriptionId || typeof transcriptionId !== "string") {
    return privateJson({ error: "Missing transcriptionId" }, { status: 400 });
  }

  if (!rating || !Number.isInteger(rating) || rating < 1 || rating > 5) {
    return privateJson({ error: "Rating must be an integer between 1 and 5" }, { status: 400 });
  }

  if (typeof wouldRecommend !== "boolean") {
    return privateJson({ error: "Missing recommendation value" }, { status: 400 });
  }

  if (!wouldRecommend && (!notRecommendReason || notRecommendReason.trim() === "")) {
    return privateJson({ error: "Please tell us why you would not recommend it" }, { status: 400 });
  }

  const { data: transcription, error: transcriptionError } = await supabase
    .from("transcriptions")
    .select("id, user_id")
    .eq("id", transcriptionId)
    .eq("is_deleted", false)
    .single();

  if (transcriptionError || !transcription || transcription.user_id !== user.id) {
    return privateJson({ error: "Transcription not found" }, { status: 404 });
  }

  const { error: insertError } = await supabase
    .from("transcription_feedback")
    .upsert(
      {
        user_id: user.id,
        transcription_id: transcriptionId,
        rating,
        feedback_text: feedback.trim() || null,
        would_recommend: wouldRecommend,
        not_recommend_reason:
          wouldRecommend ? null : (notRecommendReason?.trim() || null),
        // Only set when reported, so a later re-submit doesn't erase an issue.
        ...(issueText ? { issue_text: issueText } : {}),
      },
      { onConflict: "user_id,transcription_id" }
    );

  if (insertError) {
    console.error("Failed to save feedback:", insertError);
    return privateJson({ error: "Failed to save feedback" }, { status: 500 });
  }

  await notifyOwner(
    [
      issueText ? "⚠️ HelaVoice ISSUE reported — please follow up" : "⭐ HelaVoice review",
      `${"★".repeat(rating)}${"☆".repeat(5 - rating)} · ${wouldRecommend ? "would recommend" : "would NOT recommend"}`,
      `User: ${user.email ?? user.id}`,
      issueText && `Issue: ${issueText}`,
      !wouldRecommend && notRecommendReason?.trim() && `Why not: ${notRecommendReason.trim()}`,
      feedback.trim() && `Comment: ${feedback.trim()}`,
      `Transcription: ${transcriptionId}`,
    ]
      .filter(Boolean)
      .join("\n")
  );

  return privateJson({ success: true });
}
