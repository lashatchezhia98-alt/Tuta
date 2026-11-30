/** @typedef {{id: string, label_ka: string, label_en: string, active: boolean}} CommunityTopic */
/** @type {CommunityTopic[]} */
export const defaultCommunityTopics = [
  { id: "cycle", label_ka: "ციკლი", label_en: "Cycle", active: true },
  { id: "symptoms", label_ka: "სიმპტომები", label_en: "Symptoms", active: true },
  { id: "wellbeing", label_ka: "კეთილდღეობა", label_en: "Wellbeing", active: true },
  { id: "nutrition", label_ka: "კვება", label_en: "Nutrition", active: true },
  { id: "pregnancy", label_ka: "ორსულობა", label_en: "Pregnancy", active: true },
  { id: "questions", label_ka: "კითხვები", label_en: "Questions", active: true },
];

export const communityTopicsPath = "/api/community/topics";

/** @param {CommunityTopic[]} catalog @param {string} id @param {"ka" | "en"} lang */
export function topicLabel(catalog, id, lang) {
  const topic = catalog.find(row => row.id === id);
  return topic ? (lang === "ka" ? topic.label_ka : topic.label_en) : (lang === "ka" ? "სხვა თემა" : "Other topic");
}

/** @param {CommunityTopic[]} catalog @param {string | undefined} previousTopic */
export function selectableTopics(catalog, previousTopic) {
  return catalog.filter(topic => topic.active || topic.id === previousTopic);
}

export const validTopicId = value => typeof value === "string" && /^[a-z][a-z0-9_-]{0,62}$/.test(value);
