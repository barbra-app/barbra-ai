import { getFirestoreDocument, queryFirestoreDocuments } from "@/lib/firebase/firestore-rest";
import { manualSources } from "@/lib/data/manual-sources";
import type { AnalyticsQuery, ConcertManualSource, ConcertQuery } from "@/lib/domain/analytics";

export interface CampaignAnalyticsScope {
  source: string;
  accountId: string;
  campaignId: string;
}

export interface AnalyticsScope {
  clientId: string;
  campaigns: CampaignAnalyticsScope[];
}

function requiredString(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export function concertNamePatterns(data: Record<string, unknown> | undefined): string[] {
  const raw = Array.isArray(data?.namePatterns) ? data.namePatterns : [data?.namePattern];
  return raw.map(requiredString).filter((pattern): pattern is string => pattern !== null);
}

// "source:campaignId" keys — see Concert.excludedCampaignIds for why these exist.
export function concertExcludedCampaignIds(data: Record<string, unknown> | undefined): string[] {
  const raw = Array.isArray(data?.excludedCampaignIds) ? data.excludedCampaignIds : [];
  return raw.map(requiredString).filter((key): key is string => key !== null);
}

// See Concert.returnPercent — undefined (not configured) falls back to the
// pipeline's own default markup, handled downstream in the repository.
export function concertReturnPercent(data: Record<string, unknown> | undefined): number | undefined {
  const value = data?.returnPercent;
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function campaignScope(data: Record<string, unknown> | undefined): CampaignAnalyticsScope | null {
  const source = requiredString(data?.source ?? data?.channel);
  const accountId = requiredString(data?.accountId);
  const campaignId = requiredString(data?.externalCampaignId);
  return source && accountId && campaignId ? { source, accountId, campaignId } : null;
}

/**
 * Translates Firebase catalog ids into the canonical BigQuery identifiers.
 * Firebase owns tenancy/access; BigQuery only knows clients and ad-platform ids.
 */
export async function resolveAnalyticsScope(query: AnalyticsQuery, firebaseIdToken?: string): Promise<AnalyticsScope> {
  // The campaign(s) lookup is keyed only by query ids, not by organization/
  // project's results, so it goes out in the same wave instead of waiting.
  const [organization, project, campaignOrCampaigns] = await Promise.all([
    getFirestoreDocument("organizations", query.organizationId, firebaseIdToken),
    getFirestoreDocument("projects", query.projectId, firebaseIdToken),
    query.campaignId
      ? getFirestoreDocument("campaigns", query.campaignId, firebaseIdToken)
      : queryFirestoreDocuments("campaigns", "projectId", query.projectId, firebaseIdToken),
  ]);

  if (!organization.exists || !project.exists) throw new Error("ANALYTICS_SCOPE_NOT_FOUND");
  if (requiredString(project.data.organizationId) !== query.organizationId) {
    throw new Error("ANALYTICS_SCOPE_MISMATCH");
  }

  const clientId = requiredString(organization.data.analyticsClientId);
  if (!clientId) throw new Error("ANALYTICS_CLIENT_NOT_CONFIGURED");

  if (query.campaignId) {
    const campaign = campaignOrCampaigns as Awaited<ReturnType<typeof getFirestoreDocument>>;
    if (!campaign.exists || requiredString(campaign.data.projectId) !== query.projectId) {
      throw new Error("ANALYTICS_CAMPAIGN_NOT_FOUND");
    }
    const scope = campaignScope(campaign.data);
    if (!scope) throw new Error("ANALYTICS_CAMPAIGN_NOT_CONFIGURED");
    return { clientId, campaigns: [scope] };
  }

  const campaigns = campaignOrCampaigns as Awaited<ReturnType<typeof queryFirestoreDocuments>>;
  const scopes = campaigns
    .map((document) => campaignScope(document.data))
    .filter((scope): scope is CampaignAnalyticsScope => scope !== null);

  if (!scopes.length) throw new Error("ANALYTICS_PROJECT_NOT_CONFIGURED");
  return { clientId, campaigns: scopes };
}

// One per concert covered by the scope (a single-concert query has exactly
// one). Each result row from BigQuery carries its own campaign_name, which
// the repository matches against a group's namePatterns (same matchesConcert
// logic used everywhere else) to find which concert, and so which
// returnPercent, that row belongs to, even when several concerts' campaigns
// are combined in one "resumen" query.
export interface ConcertReturnPercentGroup {
  namePatterns: string[];
  returnPercent?: number;
}

export interface ConcertAnalyticsScope {
  clientId: string;
  namePatterns: string[];
  excludedCampaignIds: string[];
  manualSources: ConcertManualSource[];
  returnPercentGroups: ConcertReturnPercentGroup[];
}

/**
 * Translates a Firestore artist/concert selection into the raw campaign_name
 * prefixes used to match campaigns across sources in BigQuery. A single
 * concert resolves to one pattern; omitting concertId resolves to every
 * concert under that artist (the combined multi-date summary).
 */
export async function resolveConcertScope(query: ConcertQuery, firebaseIdToken?: string): Promise<ConcertAnalyticsScope> {
  // Every read below is keyed only by the incoming query ids, not by any
  // other read's result, so they all go out in one wave instead of waiting
  // on organization/project before even starting the concert lookup.
  const [organization, project, concertOrConcerts] = await Promise.all([
    getFirestoreDocument("organizations", query.organizationId, firebaseIdToken),
    getFirestoreDocument("projects", query.projectId, firebaseIdToken),
    query.concertId
      ? getFirestoreDocument("concerts", query.concertId, firebaseIdToken)
      : queryFirestoreDocuments("concerts", "artistId", query.artistId, firebaseIdToken),
  ]);

  if (!organization.exists || !project.exists) throw new Error("ANALYTICS_SCOPE_NOT_FOUND");
  if (requiredString(project.data.organizationId) !== query.organizationId) {
    throw new Error("ANALYTICS_SCOPE_MISMATCH");
  }

  const clientId = requiredString(organization.data.analyticsClientId);
  if (!clientId) throw new Error("ANALYTICS_CLIENT_NOT_CONFIGURED");

  if (query.concertId) {
    const concert = concertOrConcerts as Awaited<ReturnType<typeof getFirestoreDocument>>;
    if (!concert.exists || requiredString(concert.data.projectId) !== query.projectId || requiredString(concert.data.artistId) !== query.artistId) {
      throw new Error("ANALYTICS_CONCERT_NOT_FOUND");
    }
    const namePatterns = concertNamePatterns(concert.data);
    if (!namePatterns.length) throw new Error("ANALYTICS_CONCERT_NOT_CONFIGURED");
    return {
      clientId,
      namePatterns,
      excludedCampaignIds: concertExcludedCampaignIds(concert.data),
      manualSources: manualSources(concert.data.manualSources, concertReturnPercent(concert.data)),
      returnPercentGroups: [{ namePatterns, returnPercent: concertReturnPercent(concert.data) }],
    };
  }

  // Firestore REST queries only filter on one field; narrow by artistId and
  // verify projectId in memory rather than adding a compound index.
  const concerts = concertOrConcerts as Awaited<ReturnType<typeof queryFirestoreDocuments>>;
  const matchingConcerts = concerts.filter((document) => requiredString(document.data.projectId) === query.projectId);
  const namePatterns = matchingConcerts.flatMap((document) => concertNamePatterns(document.data));
  const excludedCampaignIds = matchingConcerts.flatMap((document) => concertExcludedCampaignIds(document.data));

  if (!namePatterns.length) throw new Error("ANALYTICS_ARTIST_NOT_CONFIGURED");
  return {
    clientId,
    namePatterns,
    excludedCampaignIds,
    manualSources: matchingConcerts.flatMap((document) => manualSources(document.data.manualSources, concertReturnPercent(document.data))),
    returnPercentGroups: matchingConcerts
      .map((document) => ({ namePatterns: concertNamePatterns(document.data), returnPercent: concertReturnPercent(document.data) }))
      .filter((group) => group.namePatterns.length > 0),
  };
}

export interface ProjectEventScope {
  id: string;
  artistId: string;
  displayName: string;
  namePatterns: string[];
  excludedCampaignIds: string[];
  photoUrl?: string;
  artistName: string;
  artistPhotoUrl?: string;
}

/**
 * Every concert/event configured across the whole project, regardless of
 * artist, used to rank events and ads for the Dashboard tab. Takes clientId as an argument
 * (rather than re-resolving it) since callers already have it from resolveAnalyticsScope.
 */
export async function resolveProjectConcertScope(query: { projectId: string }, firebaseIdToken?: string): Promise<ProjectEventScope[]> {
  const [concerts, artists] = await Promise.all([
    queryFirestoreDocuments("concerts", "projectId", query.projectId, firebaseIdToken),
    queryFirestoreDocuments("artists", "projectId", query.projectId, firebaseIdToken),
  ]);

  const artistsById = new Map(artists.map((document) => [document.id, document.data]));

  return concerts
    .map((document): ProjectEventScope | null => {
      const namePatterns = concertNamePatterns(document.data);
      const artistId = requiredString(document.data.artistId);
      if (!namePatterns.length || !artistId) return null;
      const artist = artistsById.get(artistId);
      return {
        id: document.id,
        artistId,
        displayName: requiredString(document.data.displayName) ?? "",
        namePatterns,
        excludedCampaignIds: concertExcludedCampaignIds(document.data),
        photoUrl: requiredString(document.data.photoUrl) ?? undefined,
        artistName: requiredString(artist?.displayName) ?? "",
        artistPhotoUrl: requiredString(artist?.photoUrl) ?? undefined,
      };
    })
    .filter((scope): scope is ProjectEventScope => scope !== null);
}
