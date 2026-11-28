import { privateJson } from "@/lib/api-response";
import { apiError, authenticateApiKey, isApiError } from "@/lib/api/keys";
import { getCredits } from "@/lib/api/transcribe-core";

export async function GET(request: Request) {
  const auth = await authenticateApiKey(request);
  if (isApiError(auth)) return apiError(auth);
  const credits = await getCredits(auth.userId);
  return isApiError(credits) ? apiError(credits) : privateJson({ credits });
}
