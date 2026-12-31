import { describe, expect, it } from "vitest";
import { senderAuthenticated } from "./mailbox-sender";

const google = (rest: string) => [`mx.google.com;\r\n       ${rest}`];
const spf = "spf=pass (google.com: domain of bounce@mail.example designates 192.0.2.1 as permitted sender) smtp.mailfrom=bounce@mail.example";

describe("whether Gmail confirmed who sent a message", () => {
  it.each([
    ["DMARC passed for the sender", "stripe.com", google(`${spf}; dmarc=pass (p=REJECT sp=REJECT dis=NONE) header.from=stripe.com`)],
    ["the sender's own signature passed", "clay.com", google(`dkim=pass header.i=@clay.com header.s=s1 header.b=abc; ${spf}`)],
    ["a signature names a whole address", "clay.com", google("dkim=pass header.i=billing@clay.com header.b=abc")],
    ["a parent domain signed for a subdomain", "mail.clay.com", google("dkim=pass header.i=@clay.com header.b=abc")],
    ["the second signature is the sender's", "clay.com", google("dkim=pass header.i=@amazonses.com header.b=a; dkim=pass header.i=@clay.com header.b=b")],
  ])("yes when %s", (_, host, results) => {
    expect(senderAuthenticated(host, results)).toBe(true);
  });
  it.each([
    ["nothing was recorded", []],
    ["only another company signed it", google(`dkim=pass header.i=@amazonses.com header.b=a; ${spf}`)],
    ["the checks failed", google("dkim=fail header.i=@clay.com; dmarc=fail (p=NONE) header.from=clay.com")],
    ["a lookalike signed it", google("dkim=pass header.i=@notclay.com header.b=a")],
    ["the sender's domain is only the start of another", google("dkim=pass header.i=@clay.com.evil.example header.b=a")],
    ["another server says so", ["mail.evil.example; dkim=pass header.i=@clay.com header.b=a"]],
    ["a forged result sits below Google's own", [...google("dkim=none; spf=fail smtp.mailfrom=me@evil.example"), ...google("dkim=pass header.i=@clay.com header.b=a")]],
    ["the claim is inside a quoted address", google("spf=pass smtp.mailfrom=\"x; dkim=pass header.i=@clay.com \"@evil.example")],
    ["the claim is inside a comment", google("spf=pass (domain of x; dkim=pass header.i=@clay.com ) smtp.mailfrom=x@evil.example")],
    ["a quote never closes", google("dkim=pass header.i=@clay.com header.b=a; spf=pass smtp.mailfrom=\"x")],
  ])("no when %s", (_, results) => {
    expect(senderAuthenticated("clay.com", results)).toBe(false);
  });
});
