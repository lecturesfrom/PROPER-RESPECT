import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import { getPublicProfile } from "@/src/data/get-public-profile";
import { shareImageText } from "@/src/server/page-share-image";
import { publicSiteOrigin } from "@/src/server/public-site";
import { publicBrandMark } from "@/src/server/site-identity-image";

/** A page can change or be deleted, so no copy of its image is kept: each request reads the page as it is now. */
const CACHE = "no-store";
const LONG_NAME = 14;
const VERY_LONG_NAME = 26;
const LONG_FOOTER = 45;

export async function GET(_request: Request, { params }: { params: Promise<{ handle: string }> }) {
  const profile = await getPublicProfile((await params).handle);
  if (!profile) return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  const { name, counts, tools, more } = shareImageText(profile);
  const [mark, archivo] = await Promise.all([publicBrandMark(), readFile(join(process.cwd(), "app/_homepage-fonts/Archivo-Black-Latin.ttf"))]);
  const nameSize = name.length > VERY_LONG_NAME ? 64 : name.length > LONG_NAME ? 88 : 120;
  return new ImageResponse(
    <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", width: "100%", height: "100%", background: "#ffe600", color: "#000000", padding: "52px 64px", fontFamily: "Archivo", fontWeight: 900 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 20, fontSize: 30 }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={mark} alt="" width={66} height={55} />
        <span>PROPER RESPECT</span>
      </div>
      <div style={{ display: "flex", flexDirection: "column" }}>
        <div style={{ display: "flex", fontSize: nameSize, lineHeight: 0.95, letterSpacing: -3, maxHeight: nameSize * (nameSize === 64 ? 3 : 2), overflow: "hidden", wordBreak: "break-word" }}>{name.toUpperCase()}</div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 12, marginTop: 32 }}>
          {tools.map((tool, index) => <div key={index} style={{ display: "flex", maxWidth: 700, overflow: "hidden", background: "#000000", color: "#ffe600", padding: "8px 18px", fontSize: 30 }}>{tool}</div>)}
          {more > 0 && tools.length > 0 && <div style={{ display: "flex", border: "3px solid #000000", padding: "5px 15px", fontSize: 30 }}>{`+${more}`}</div>}
        </div>
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", borderTop: "4px solid #000000", paddingTop: 22, fontSize: counts.length + profile.handle.length > LONG_FOOTER ? 20 : 26 }}>
        <div>{counts}</div>
        <div>{`${publicSiteOrigin().host}/${profile.handle}`}</div>
      </div>
    </div>,
    { width: 1200, height: 630, fonts: [{ name: "Archivo", data: archivo, weight: 900, style: "normal" }], headers: { "cache-control": CACHE } },
  );
}
