// TEMPORARY: checks that every website in the product list answers. Never merged.
import * as entries from "../../src/domain/product-directory-entries.ts";
const list = (Object.values(entries).find(Array.isArray) as { slug: string; website: string }[]).map(({ slug, website }) => ({ slug, website }));
const check = async ({ slug, website }: { slug: string; website: string }) => {
  try {
    const response = await fetch(website, { redirect: "follow", signal: AbortSignal.timeout(12_000), headers: { "user-agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36", accept: "text/html" } });
    const moved = new URL(response.url).hostname.replace(/^www\./, "") !== new URL(website).hostname.replace(/^www\./, "");
    return response.ok && !moved ? null : `${slug} ${website} ${response.status}${moved ? ` -> ${response.url.slice(0, 120)}` : ""}`;
  } catch (error) { return `${slug} ${website} ${(error as Error).cause ?? error}`.slice(0, 200); }
};
const answers: (string | null)[] = [];
for (let index = 0; index < list.length; index += 40) answers.push(...await Promise.all(list.slice(index, index + 40).map(check)));
console.log(`LINK checked ${list.length}`);
for (const line of answers) if (line) console.log(`LINK ${line}`);
