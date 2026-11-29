import { privateJson } from "@/lib/api-response";
import { apiError, authenticateApiKey, isApiError } from "@/lib/api/keys";
import { getCredits } from "@/lib/api/transcribe-core";
import { checkRateLimit } from "@/lib/rate-limit";

export async function GET(request: Request) {
  const auth = await authenticateApiKey(request);
  if (isApiError(auth)) return apiError(auth);
  if (!(await checkRateLimit(`api:${auth.keyId}`))) {
    return apiError({ status: 429, code: "rate_limited", message: "Too many requests. Please slow down and try again." });
  }
  const credits = await getCredits(auth.userId);
  return isApiError(credits) ? apiError(credits) : privateJson({ credits });
}
