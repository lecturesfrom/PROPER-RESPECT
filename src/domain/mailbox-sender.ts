export function senderDomain(from: string): string | null {
  // Deliberately narrow: a single plain mailbox or display-name <mailbox>.
  // Sender headers are unverified source text; they establish no account or usage claim.
  const match = from.match(/^(?:[^<>\r\n,]*<)?[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@((?:[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?\.)+[a-zA-Z]{2,})(>)?$/);
  if (!match || from.includes("<") !== Boolean(match[2])) return null;
  return match[1].toLowerCase();
}

/**
 * Whether Gmail itself checked that a message came from its sender's domain. Anyone can write any From address, so mail
 * that is shown to others as proof needs this. Reads the receiving server's Authentication-Results header, topmost first:
 * Google adds its own above anything the message arrived with.
 */
export function senderAuthenticated(host: string, results: readonly string[]): boolean {
  const google = results.find(value => /^\s*mx\.google\.com\s*;/i.test(value));
  if (!google) return false;
  // A sender chooses the text inside quotes and comments, so neither may be read as a result.
  let text = google.replace(/"(?:[^"\\]|\\.)*"/g, "");
  for (let before = ""; before !== text;) { before = text; text = text.replace(/\([^()]*\)/g, ""); }
  if (/["()]/.test(text)) return false;
  const aligned = (domain: string | undefined) => domain !== undefined && domain.includes(".") &&
    (host === domain || host.endsWith(`.${domain}`) || domain.endsWith(`.${host}`));
  return text.split(";").some(result => {
    const property = /^\s*dmarc=pass\s/i.test(result) ? /\sheader\.from=(\S+)/i : /^\s*dkim=pass\s/i.test(result) ? /\sheader\.[id]=\S*?@?([^\s@]+)(?=\s|$)/i : null;
    return property !== null && aligned(property.exec(result)?.[1].toLowerCase());
  });
}
