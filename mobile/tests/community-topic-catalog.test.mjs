import assert from "node:assert/strict";
import test from "node:test";
import { defaultCommunityTopics, selectableTopics, topicLabel } from "../src/community-topics.mjs";
import { sourceModule } from "../../tests/source-loader.mjs";

test("retired topics retain their names on old posts but are not available for new ones", () => {
  const removed = { ...defaultCommunityTopics[0], active: false };
  const added = { id: "topic_fixture", label_ka: "ახალი თემაა", label_en: "New topic", active: true };
  const catalog = [removed, added];
  assert.deepEqual(selectableTopics(catalog, undefined), [added]);
  assert.deepEqual(selectableTopics(catalog, removed.id), [removed, added]);
  assert.equal(topicLabel(catalog, removed.id, "ka"), removed.label_ka);
  assert.equal(topicLabel(catalog, added.id, "en"), added.label_en);
});

test("admin can add, rename and remove topics without deleting rows or changing their identifiers", async () => {
  const stored = [];
  class ApiError extends Error { constructor(status, message) { super(message); this.status = status; } }
  let allowed = false;
  const db = { from(table) {
    assert.equal(table, "community_topics");
    return {
      insert: async data => { stored.push({ active: true, ...data }); return { data: null }; },
      update: patch => ({ eq: (_column, id) => ({ select: () => ({ maybeSingle: async () => {
        const row = stored.find(item => item.id === id);
        return { data: row ? Object.assign(row, patch) : null };
      } }) }) }),
    };
  } };
  const route = sourceModule("app/api/admin/community-topics/route.ts", {
    "@/lib/community-topic-catalog": { readCommunityTopicCatalog: async () => stored },
    "@/lib/platform-server": {
      ApiError, checked: value => value.data, result: (data, status) => Response.json(data, { status }),
      failure: error => Response.json({ error: error.message }, { status: error.status ?? 500 }),
      requireAdmin: async (request, ownerOnly, section) => {
        assert.equal(ownerOnly, false); assert.equal(section, "community-posts");
        if (!allowed || request.headers.get("origin") !== "https://tutahealth.ge") throw new ApiError(403, "denied");
        return db;
      },
    },
  });
  const send = (method, body, origin = "https://tutahealth.ge") => route[method](new Request("https://tutahealth.ge/api/admin/community-topics", { method, headers: { origin, "Content-Type": "application/json" }, body: JSON.stringify(body) }));
  assert.equal((await send("POST", { ka: "ქართულად", en: "English" })).status, 403);
  allowed = true;
  assert.equal((await send("POST", { ka: "ქართულად", en: "English" }, "https://example.com")).status, 403);
  assert.equal((await send("POST", { ka: " ", en: "English" })).status, 400);
  assert.equal((await send("POST", { ka: "თემა", en: "Topic" })).status, 201);
  const [{ id }] = stored;
  assert.equal((await send("PATCH", { id, ka: "ახალი სახელი", en: "New label" })).status, 200);
  assert.equal((await send("PATCH", { id, active: false })).status, 200);
  assert.deepEqual(stored, [{ id, label_ka: "ახალი სახელი", label_en: "New label", active: false }]);
});
