import { accountCart, cartAction } from "@/lib/account-market-cart";
import { ApiError, failure, requireFeature, requireUser, result } from "@/lib/platform-server";

export async function GET(request: Request) {
  try {
    const { db, user } = await requireUser(request);
    await requireFeature(db, "market");
    return result(await accountCart(db, user.id));
  } catch (error) { return failure(error); }
}

export async function POST(request: Request) {
  try {
    const { db, user } = await requireUser(request);
    await requireFeature(db, "market");
    let body: unknown;
    try {
      const raw = await request.text();
      if (raw.length > 32_000) throw new Error();
      body = JSON.parse(raw);
    } catch { throw new ApiError(400, "კალათის მონაცემები არასწორია."); }
    return result(await accountCart(db, user.id, cartAction(body)));
  } catch (error) { return failure(error); }
}
