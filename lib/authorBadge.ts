export type AuthorBadgeTier = "beginner" | "intermediate" | "writha_author";

export type AuthorBadgeData = {
  tier: AuthorBadgeTier;
  label: string;
  color: string;
  publishedWorks: number;
};

export function getAuthorBadgeForCount(count: number): AuthorBadgeData | null {
  const publishedWorks = Math.max(0, Math.floor(Number(count) || 0));
  if (publishedWorks < 1) return null;
  if (publishedWorks < 3) return { tier: "beginner", label: "Beginner Writer", color: "#3182F6", publishedWorks };
  if (publishedWorks < 5) return { tier: "intermediate", label: "Intermediate Writer", color: "#E6499A", publishedWorks };
  return { tier: "writha_author", label: "Writha Author", color: "#D4A017", publishedWorks };
}

export function getAuthorBadge(profile?: Record<string, any> | null): AuthorBadgeData | null {
  if (!profile) return null;
  const count = Number(profile.publishedWorksCount)
    || Number(profile.booksPublished || 0) + Number(profile.articlesPublished || 0) + Number(profile.researchPublished || 0);
  return getAuthorBadgeForCount(count);
}
