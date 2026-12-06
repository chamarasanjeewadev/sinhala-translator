// Feature requests + votes (see supabase-migration-2026-12-feature-requests.sql).
// Shared by the API routes and the board, so keep it free of server-only imports.

export const FEATURE_TITLE = { min: 3, max: 100 } as const;
export const FEATURE_DESC_MAX = 600;
/** Per account, so one user can't fill the board. */
export const FEATURE_MAX_PER_USER = 5;
export const FEATURE_STATUSES = ["open", "planned", "building", "shipped", "declined", "hidden"] as const;
export type FeatureStatus = (typeof FEATURE_STATUSES)[number];

export const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
export const isFeatureStatus = (v: unknown): v is FeatureStatus => FEATURE_STATUSES.includes(v as FeatureStatus);

/** Clean, length-checked title/description from a request body, or null when it isn't acceptable. */
export function parseFeatureRequest(body: unknown): { title: string; description: string | null } | null {
  if (!body || typeof body !== "object") return null;
  const { title, description } = body as Record<string, unknown>;
  if (typeof title !== "string" || (description != null && typeof description !== "string")) return null;
  const cleanTitle = title.replace(/\s+/g, " ").trim();
  const cleanDesc = (description as string | null | undefined)?.trim() || null;
  if (cleanTitle.length < FEATURE_TITLE.min || cleanTitle.length > FEATURE_TITLE.max) return null;
  if (cleanDesc && cleanDesc.length > FEATURE_DESC_MAX) return null;
  return { title: cleanTitle, description: cleanDesc };
}

export type FeatureItem = {
  id: string;
  key: string | null;
  title: string;
  description: string | null;
  status: FeatureStatus;
  votes: number;
  votedByMe: boolean;
};

export type FeatureBoard = { signedIn: boolean; isAdmin: boolean; items: FeatureItem[] };
