import { randomUUID } from "node:crypto";
import { readAdminJson } from "@/lib/admin-request";
import { readCommunityTopicCatalog } from "@/lib/community-topic-catalog";
import { ApiError, checked, failure, requireAdmin, result } from "@/lib/platform-server";
import { validTopicId } from "@/mobile/src/community-topics.mjs";

export async function GET(request: Request) {
  try {
    const db = await requireAdmin(request, false, "community-posts");
    return result({ topics: await readCommunityTopicCatalog(db) });
  } catch (error) { return failure(error); }
}

function label(value: unknown) {
  const clean = typeof value === "string" ? value.trim() : "";
  const characters = Array.from(clean);
  if (!characters.length || characters.length > 60 || characters.some((character) => {
    const code = character.charCodeAt(0);
    return code < 32 || code === 127;
  })) throw new ApiError(400, "შეიყვანე თემის ორივე სახელი (1–60 სიმბოლო).");
  return clean;
}

export async function POST(request: Request) {
  try {
    const db = await requireAdmin(request, false, "community-posts");
    const input = await readAdminJson(request, 4096).catch(() => { throw new ApiError(400, "არასწორი მონაცემები."); });
    checked(await db.from("community_topics").insert({ id: `topic_${randomUUID()}`, label_ka: label(input.ka), label_en: label(input.en) }));
    return result({ topics: await readCommunityTopicCatalog(db) }, 201);
  } catch (error) { return failure(error); }
}

export async function PATCH(request: Request) {
  try {
    const db = await requireAdmin(request, false, "community-posts");
    const input = await readAdminJson(request, 4096).catch(() => { throw new ApiError(400, "არასწორი მონაცემები."); });
    if (!validTopicId(input.id)) throw new ApiError(400, "არასწორი თემა.");
    const patch = typeof input.active === "boolean" ? { active: input.active } : { label_ka: label(input.ka), label_en: label(input.en) };
    const topic = checked(await db.from("community_topics").update(patch).eq("id", input.id).select("id").maybeSingle());
    if (!topic) throw new ApiError(404, "თემა ვერ მოიძებნა.");
    return result({ topics: await readCommunityTopicCatalog(db) });
  } catch (error) { return failure(error); }
}
