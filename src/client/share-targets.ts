import { isHttpUrl } from "@/src/domain/http-url";

/** Where a page's link can be posted. Each opens the site's own composer with the link in it; nothing is posted from here. */
export function shareTargets(url: string, text: string): { name: string; href: string }[] {
  if (!isHttpUrl(url)) return [];
  const link = encodeURIComponent(url);
  return [
    { name: "LinkedIn", href: `https://www.linkedin.com/sharing/share-offsite/?url=${link}` },
    { name: "X", href: `https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${link}` },
  ];
}
