export const fulfillmentStates = [
  "new",
  "packing",
  "shipped",
  "delivered",
  "cancelled",
] as const;
export type Fulfillment = (typeof fulfillmentStates)[number];
export function canFulfill(from: string, to: string, payment: string) {
  if (to === "cancelled") return from === "new" || from === "packing";
  if (payment !== "approved") return false;
  return (
    (
      {
        new: ["packing"],
        packing: ["shipped"],
        shipped: ["delivered"],
      } as Record<string, string[]>
    )[from]?.includes(to) ?? false
  );
}
export const fulfillmentLabels: Record<Fulfillment, [string, string]> = {
  new: ["ახალი", "New"],
  packing: ["მზადდება", "Packing"],
  shipped: ["გაგზავნილი", "Shipped"],
  delivered: ["მიწოდებული", "Delivered"],
  cancelled: ["გაუქმებული", "Cancelled"],
};
export const paymentLabels: Record<string, [string, string]> = {
  pending: ["დადასტურებას ველოდებით", "Waiting for confirmation"],
  approved: ["გადახდილია", "Paid"],
  declined: ["გადახდა ვერ დასრულდა", "Payment did not complete"],
  expired: ["გადახდის ვადა ამოიწურა", "Payment expired"],
  reversed: ["დაბრუნებული", "Reversed"],
  processing: ["დადასტურებას ველოდებით", "Waiting for confirmation"],
  created: ["დადასტურებას ველოდებით", "Waiting for confirmation"],
  failed: ["გადახდა ვერ დასრულდა", "Payment did not complete"],
};
export const orderStatusPollMs = 5000;
export const orderStatusPollLimitMs = 90_000;
const finishedPayment = new Set(["approved", "declined", "expired", "reversed", "failed"]);
export function isPaymentUnconfirmed(status: string) {
  return !finishedPayment.has(status);
}
export function orderPaymentNextStep(status: string, fulfillment: string, ka: boolean) {
  const t = (georgian: string, english: string) => ka ? georgian : english;
  if (isPaymentUnconfirmed(status)) return t(
    "გადახდის დადასტურებას ველოდებით. ამ შეკვეთაზე თანხა ხელახლა არ გადაიხადო.",
    "We’re waiting for payment confirmation. Don’t pay for this order again.",
  );
  if (status === "approved") {
    if (fulfillment === "delivered") return t("შეკვეთა მიწოდებულია.", "Your order has been delivered.");
    if (fulfillment === "shipped") return t("შეკვეთა გზაშია. მიწოდების სტატუსს აქ ნახავ.", "Your order is on its way. Track delivery here.");
    if (fulfillment === "cancelled") return t("მიწოდება გაუქმებულია. თანხის დაბრუნების სტატუსი ცალკე მოწმდება.", "Delivery was cancelled. The refund status is checked separately.");
    return t("გადახდა დადასტურდა. მომზადებისა და მიწოდების სტატუსს აქ ნახავ.", "Payment is confirmed. Check this page for packing and delivery updates.");
  }
  if (status === "reversed") return t("გადახდა დაბრუნებულია. დამატებითი ინფორმაცია გადახდის პროვაიდერთან გადაამოწმე.", "Payment was reversed. Check with the payment provider for details.");
  return t("გადახდა არ დადასტურდა. თუ თანხა ჩამოგეჭრა, ხელახლა გადახდამდე გადაამოწმე ბანკთან.", "Payment was not confirmed. If you were charged, check with your bank before trying again.");
}
export function paymentTone(status: string) {
  if (status === "approved") return "success";
  if (["declined", "expired", "reversed", "failed"].includes(status)) return "error";
  return "action";
}
export type MarketOrder = {
  order_id: string;
  order_number?: number | null;
  recipient_phone?: string | null;
  delivery_fee_tetri?: number;
  created_at: string;
  total_tetri: number;
  status: string;
  fulfillment_status: Fulfillment;
  mode: string;
  recipient_name: string;
  address: string;
  latitude: number | null;
  longitude: number | null;
  items: { name: string; quantity: number; price_tetri: number }[];
};
