import { predictionDateKey } from "./cycle.mjs";

/** @param {boolean} ka @param {boolean} doctor */
export function careChatPrivacy(ka, doctor = false) {
  return ka
    ? `მიმოწერას მხოლოდ შენ და ${doctor ? "პაციენტი" : "ექიმი"} ხედავთ. შეტყობინებები გაგზავნიდან 48 საათში ჩატიდან იშლება.`
    : `Only you and ${doctor ? "the patient" : "the doctor"} can see this conversation. Messages are removed from the chat 48 hours after sending.`;
}

/** @param {{ has_unread?: boolean }[]} threads
 * @param {{ status: string, consultation_slots?: { starts_at: string } | null }[]} bookings
 * @param {{ starts_at: string }[]} slots */
export function careOverview(threads, bookings, slots, now = Date.now()) {
  const currentDay = predictionDateKey(new Date(now));
  const confirmed = bookings.filter(booking => booking.status === "confirmed" &&
    Number.isFinite(Date.parse(booking.consultation_slots?.starts_at ?? "")))
    .sort((a, b) => Date.parse(a.consultation_slots.starts_at) - Date.parse(b.consultation_slots.starts_at));
  return {
    unread: threads.filter(thread => thread.has_unread === true).length,
    nextVisit: confirmed.find(booking => Date.parse(booking.consultation_slots.starts_at) >= now) ?? null,
    todayVisits: confirmed.filter(booking => predictionDateKey(new Date(booking.consultation_slots.starts_at)) === currentDay),
    openSlots: slots.filter(slot => Date.parse(slot.starts_at) >= now)
      .sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at)),
  };
}
