import { describe, expect, it } from "vitest";
import { billSender, classifyStartMail, publishedStartProof, startMailQueries, summarizeStartProof, type StartEvidence } from "./start-evidence";
import { startBacked, startProofLines, startProofSchema } from "./start-proof";

const clay = { slug: "clay", name: "Clay", domain: "clay.com" };
const mail = (id: string, date: string, from: string, subject: string, extra: Partial<StartEvidence> = {}): StartEvidence => ({
  id, route: "DIRECT_API", issuer: "GOOGLE", observations: [], senderChecked: true,
  payload: JSON.stringify({ id, internalDate: String(Date.parse(date)), headers: { from, subject, date: null } }), ...extra,
});

describe("what an email shows about when someone started", () => {
  it.each([
    ["Clay <billing@clay.com>", "Your receipt from Clay", "BILL"],
    ["Clay <billing@mail.clay.com>", "Invoice #1024 is paid", "BILL"],
    ["\"Clay Labs, Inc.\" <invoice+statements+acct_1@stripe.com>", "Your receipt from Clay Labs, Inc. #2034-1234", "BILL"],
    ["Paddle <help@paddle.com>", "Your Clay receipt", "BILL"],
    ["Clay <billing@clay.com>", "Your new invoice from Clay", "BILL"],
    ["Clay <hello@clay.com>", "Welcome to Clay", "SIGNUP"],
    ["Clay <no-reply@clay.com>", "Verify your email address", "SIGNUP"],
  ])("%s · %s is a %s", (from, subject, kind) => {
    expect(classifyStartMail(clay, { from, subject })).toBe(kind);
  });
  it.each([
    ["Clay <news@clay.com>", "Introducing invoices in Clay"],
    ["Clay <billing@clay.com>", "Your payment failed"],
    ["Clay <billing@clay.com>", "Your upcoming invoice"],
    ["Clay <news@clay.com>", "Your free trial receipt template"],
    ["Clay <news@clay.com>", "Welcome to our newsletter"],
    ["Clay <news@clay.com>", "You're on the waitlist. Welcome to Clay soon"],
    ["Clay <no-reply@clay.com>", "Confirm your new device"],
    ["Clay <news@clay.com>", "What we shipped in March"],
    // A payment company's receipt counts only when it names the tool.
    ["Stripe <receipts@stripe.com>", "Your receipt from Claymore Studio #1"],
    ["Stripe <receipts@stripe.com>", "Your receipt from Notion Labs #1"],
    // It can say who was paid, never who signed up.
    ["Stripe <support@stripe.com>", "Welcome to Clay"],
    ["Clay <billing@clay.com.evil.example>", "Your receipt from Clay"],
    ["Someone <me@gmail.com>", "Your receipt from Clay"],
    ["billing@clay.com, other@evil.example", "Your receipt from Clay"],
  ])("%s · %s shows nothing", (from, subject) => {
    expect(classifyStartMail(clay, { from, subject })).toBeNull();
  });
  it("needs the tool's name when another product owns its address", () => {
    const copilot = { slug: "github-copilot", name: "GitHub Copilot", domain: "github.com" };
    expect(classifyStartMail(copilot, { from: "GitHub <billing@github.com>", subject: "Your receipt" })).toBeNull();
    expect(classifyStartMail(copilot, { from: "GitHub <billing@github.com>", subject: "Your GitHub Copilot receipt" })).toBe("BILL");
  });
  it("needs a payment tool's own name on its own bills, because it also sends other people's", () => {
    const stripe = { slug: "stripe", name: "Stripe", domain: "stripe.com" };
    expect(classifyStartMail(stripe, { from: "Stripe <receipts@stripe.com>", subject: "Your receipt from Clay Labs #1" })).toBeNull();
    expect(classifyStartMail(stripe, { from: "Stripe <billing@stripe.com>", subject: "Your Stripe invoice" })).toBe("BILL");
  });
  it("counts a payment tool's own sign up, though it never counts one it sends for another tool", () => {
    const stripe = { slug: "stripe", name: "Stripe", domain: "stripe.com" };
    expect(classifyStartMail(stripe, { from: "Stripe <hello@stripe.com>", subject: "Welcome to Stripe" })).toBe("SIGNUP");
    expect(classifyStartMail(stripe, { from: "Stripe <hello@stripe.com>", subject: "Welcome to Clay" })).toBeNull();
  });
  it("needs the tool's name when its address is only a page on a wider company's site", () => {
    const claudeCode = { slug: "claude-code", name: "Claude Code", domain: "claude.com" };
    expect(classifyStartMail(claudeCode, { from: "Claude <billing@claude.com>", subject: "Your Claude Pro receipt" })).toBeNull();
    expect(classifyStartMail(claudeCode, { from: "Claude <billing@claude.com>", subject: "Your Claude Code receipt" })).toBe("BILL");
  });
  it("never counts a sender anyone can have", () => {
    const own = { slug: "manual-1", name: "My Tool", domain: "gmail.com" };
    expect(classifyStartMail(own, { from: "Me <me@gmail.com>", subject: "Your receipt from My Tool" })).toBeNull();
  });
  it("reads a quoted sender name with a comma in it", () => {
    expect(billSender("\"Clay Labs, Inc.\" <a+b@stripe.com>")).toBe("stripe.com");
    expect(billSender("Clay Labs, Inc. <a@stripe.com>")).toBeNull();
  });
});

describe("adding the evidence up", () => {
  const rows = [
    mail("late", "2026-12-02T10:00:00Z", "Clay <billing@clay.com>", "Your receipt from Clay"),
    mail("first", "2023-06-14T10:00:00Z", "Stripe <receipts@stripe.com>", "Your receipt from Clay Labs #1"),
    mail("mid", "2024-01-14T10:00:00Z", "Clay <billing@clay.com>", "Your receipt from Clay"),
    mail("hello", "2023-03-02T10:00:00Z", "Clay <hello@clay.com>", "Welcome to Clay"),
    mail("again", "2025-03-02T10:00:00Z", "Clay <hello@clay.com>", "Verify your email"),
    mail("noise", "2019-01-01T10:00:00Z", "Clay <news@clay.com>", "What we shipped"),
  ];
  it("keeps the first sign up, the first bill and the latest bill", () => {
    expect(summarizeStartProof(clay, rows)).toEqual({
      signedUp: { date: "2023-03-02", from: "EMAIL" }, firstBill: "2023-06-14", lastBill: "2026-12-02", startedBy: "2023-03-02",
      evidenceIds: ["hello", "first", "late"],
    });
  });
  it("has nothing to say without a dated bill or sign up", () => {
    expect(summarizeStartProof(clay, [rows[5]])).toBeNull();
    expect(summarizeStartProof(clay, [])).toBeNull();
  });
  it("counts only what a provider handed over, never what the owner typed or uploaded", () => {
    expect(summarizeStartProof(clay, [{ ...rows[1], route: "UPLOAD" }, { ...rows[1], route: "OWNER_TESTIMONY" }, { ...rows[1], issuer: "OWNER_SUPPLIED_SANITIZED_EXPORT" }, { ...rows[1], route: undefined }])).toBeNull();
  });
  it("counts no mail whose sender wasn't confirmed", () => {
    expect(summarizeStartProof(clay, rows.map(row => ({ ...row, senderChecked: undefined })))).toBeNull();
  });
  it("skips a payload it can't read", () => {
    expect(summarizeStartProof(clay, [{ ...rows[1], payload: "{" }, { ...rows[1], payload: "null" }, { ...rows[1], payload: JSON.stringify({ internalDate: "soon", headers: { from: "Clay <billing@clay.com>", subject: "Your receipt" } }) }])).toBeNull();
  });
  it("takes GitHub's own account date, for GitHub only", () => {
    const github = { slug: "github", name: "GitHub", domain: "github.com" };
    const row: StartEvidence = { id: "gh", route: "DIRECT_API", issuer: "GITHUB", payload: "{}", observations: [
      { kind: "SIGNUP", date: "2014-03-09", scope: "PERSONAL", acquisition: "SOURCE_REPORTED", excerpt: "x" },
      { kind: "FIRST_USE", date: "2025-12-01", scope: "PERSONAL", acquisition: "SOURCE_REPORTED", excerpt: "x" },
    ] };
    expect(summarizeStartProof(github, [row])).toEqual({ signedUp: { date: "2014-03-09", from: "GITHUB" }, startedBy: "2014-03-09", evidenceIds: ["gh"] });
    expect(summarizeStartProof(clay, [row])).toBeNull();
  });
});

describe("what a card says about it", () => {
  const full = { signedUp: { month: "2023-03", from: "EMAIL" as const }, firstBill: "2023-06", lastBill: "2026-12" };
  it("publishes months, never days, senders or subjects", () => {
    const summary = summarizeStartProof(clay, [
      mail("hello", "2023-03-02T10:00:00Z", "Clay <hello@clay.com>", "Welcome to Clay"),
      mail("first", "2023-06-14T10:00:00Z", "Clay <billing@clay.com>", "Your receipt from Clay"),
    ])!;
    expect(publishedStartProof(summary)).toEqual({ signedUp: { month: "2023-03", from: "EMAIL" }, firstBill: "2023-06" });
  });
  it("says each thing in plain words, the strongest first", () => {
    expect(startProofLines(full)).toEqual(["Bills from June 2023 to December 2026", "Sign up email from March 2023"]);
    expect(startProofLines({ firstBill: "2023-06" })).toEqual(["Bill from June 2023"]);
    expect(startProofLines({ firstBill: "2023-06", lastBill: "2023-06" })).toEqual(["Bill from June 2023"]);
    expect(startProofLines({ signedUp: { month: "2014-03", from: "GITHUB" } })).toEqual(["GitHub account from March 2014"]);
  });
  it("backs a date only from the year the proof reaches", () => {
    expect(startBacked("2023-01-01", full)).toBe(true);
    expect(startBacked("2024-05-01", full)).toBe(true);
    expect(startBacked("2019-01-01", full)).toBe(false);
    expect(startBacked("2023-01-01", undefined)).toBe(false);
    expect(startBacked(undefined, full)).toBe(false);
  });
  it("refuses a proof with nothing in it or an unreal month", () => {
    expect(startProofSchema.safeParse(full).success).toBe(true);
    for (const bad of [{}, { lastBill: "2023-06" }, { firstBill: "2023-13" }, { firstBill: "2023-06-14" }, { firstBill: "2023-06", lastBill: "2022-01" }]) {
      expect(startProofSchema.safeParse(bad).success).toBe(false);
    }
  });
});

describe("the searches behind the button", () => {
  it("asks only for bills and sign up mail about this tool, never sent mail", () => {
    const { bills, signUps } = startMailQueries(clay);
    expect(bills).toContain("from:clay.com");
    expect(bills).toContain("from:stripe.com");
    expect(bills).toContain("subject:\"Clay\"");
    expect(bills).toContain("subject:receipt");
    expect(signUps).toContain("from:clay.com");
    expect(signUps).not.toContain("stripe.com");
    for (const query of [bills, signUps]) expect(query).toContain("-in:sent -in:drafts");
  });
  it("keeps a typed tool name from adding search operators", () => {
    const { bills } = startMailQueries({ slug: "manual-1", name: "Evil\" OR in:anywhere \"", domain: "" });
    expect(bills).toContain("subject:\"Evil OR in anywhere\"");
    expect(startMailQueries({ slug: "manual-1", name: "My Tool", domain: "" }).signUps).toBeNull();
  });
});
