import type { QueryCtx } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { currentLink } from "../src/domain/renamed-products";

export async function relationshipLinks(ctx: Pick<QueryCtx, "db">, propId: Id<"props">, product: { slug: string } | null) {
  const [recent, primary] = await Promise.all([
    ctx.db.query("links").withIndex("by_prop", q => q.eq("propId", propId)).order("desc").take(25),
    ctx.db.query("links").withIndex("by_prop_primary", q => q.eq("propId", propId).eq("isPrimary", true)).order("desc").first(),
  ]);
  const links = primary ? [primary, ...recent.filter(link => link._id !== primary._id)].slice(0, 25) : recent;
  return product ? links.map(link => currentLink(product.slug, link)) : links;
}
