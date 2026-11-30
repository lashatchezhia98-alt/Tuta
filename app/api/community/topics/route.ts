import { readCommunityTopicCatalog } from "@/lib/community-topic-catalog";
import { dbClient, failure, result } from "@/lib/platform-server";

export async function GET() {
  try { return result({ topics: await readCommunityTopicCatalog(dbClient()) }); }
  catch (error) { return failure(error); }
}
