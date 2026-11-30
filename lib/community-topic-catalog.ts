import { type CommunityTopic, defaultCommunityTopics } from "@/mobile/src/community-topics.mjs";
import { checked, type dbClient } from "@/lib/platform-server";

export async function readCommunityTopicCatalog(db: ReturnType<typeof dbClient>): Promise<CommunityTopic[]> {
  const response = await db.from("community_topics").select("id,label_ka,label_en,active").order("created_at").order("id");
  // Allows public reads during a staggered deploy, without hiding real errors.
  if (response.error?.code === "42P01" || response.error?.code === "PGRST205") return defaultCommunityTopics;
  return checked(response) ?? [];
}
