import { predictionDateKey } from "./cycle.mjs";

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
