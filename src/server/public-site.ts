import type { Metadata } from "next";
import { allowsOriginProtocol } from "@/src/domain/http-url";
import { handleSchema } from "@/src/domain/public-profile";

export function publicSiteOrigin(): URL {
  const configured = process.env.PUBLIC_SITE_ORIGIN?.trim();
  if (!configured && process.env.NODE_ENV === "production") {
    throw new Error("PUBLIC_SITE_ORIGIN is required in production.");
  }
  const invalid = () => new Error("PUBLIC_SITE_ORIGIN must be an HTTPS origin (HTTP localhost is allowed outside production).");
  let url: URL;
  try {
    url = new URL(configured || "http://localhost:3000");
  } catch {
    throw invalid();
  }
  const local = process.env.NODE_ENV !== "production" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (!allowsOriginProtocol(url, local) || url.pathname !== "/" || url.search || url.hash) {
    throw invalid();
  }
  return url;
}

type ShareImage = { path: string; alt: string };
const siteShareImage: ShareImage = { path: "/share-image.png?v=20261117", alt: "Proper Respect. Every tool you've used counts." };

export function publicPageMetadata(title: string, description: string, handle?: string, image?: ShareImage): Metadata {
  return publicPathMetadata(title, description, handle === undefined ? "/" : `/${handleSchema.parse(handle)}`, image);
}

/** Metadata for a site path such as /search or /tools/clay. Every segment must be a lowercase handle-shaped name. */
export function publicPathMetadata(title: string, description: string, path: string, shareImage = siteShareImage): Metadata {
  const segments = path.split("/").slice(1);
  if (!path.startsWith("/") || (path !== "/" && !segments.every(segment => handleSchema.safeParse(segment).data === segment))) {
    throw new Error("A public page path must be made of handle-shaped segments.");
  }
  const origin = publicSiteOrigin();
  const url = new URL(path, origin).href;
  const image = new URL(shareImage.path, origin).href;
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: {
      type: "website",
      siteName: "Proper Respect",
      title,
      description,
      url,
      images: [{ url: image, width: 1200, height: 630, alt: shareImage.alt }],
    },
    twitter: { card: "summary_large_image", title, description, images: [image] },
  };
}
