import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

// Fills /pay from payment-links.json at build time, so the page works without JavaScript.
// An empty link shows an inactive button. A wrong link stops the build before it goes live.
const amounts = ["300", "200", "100"];
const slot = (name) => new RegExp(`<!--${name}-->([\\s\\S]*?)<!--/${name}-->`, "g");

export async function applyPaymentLinks(root, output) {
  const links = JSON.parse(await readFile(join(root, "payment-links.json"), "utf8"));
  const extra = Object.keys(links).filter((amount) => !amounts.includes(amount));
  if (extra.length) throw new Error(`payment-links.json: unknown amount ${extra.join(", ")}`);
  const used = new Set();
  for (const amount of amounts) {
    const link = (links[amount] ?? "").trim();
    links[amount] = link;
    if (!link) continue;
    const url = URL.canParse(link) ? new URL(link) : null;
    if (url?.protocol !== "https:" || !/(^|\.)mollie\.com$/.test(url.hostname) || url.username || url.port) {
      throw new Error(`payment-links.json: the $${amount} link must be an https address on mollie.com`);
    }
    if (used.has(url.href)) throw new Error(`payment-links.json: the $${amount} link is also used for another amount`);
    used.add(url.href);
  }

  const payFile = join(output, "pay/index.html");
  let pay = await readFile(payFile, "utf8");
  for (const amount of amounts) {
    const button = links[amount]
      ? `<a class="btn lime" href="${links[amount].replaceAll("&", "&amp;").replaceAll('"', "&quot;")}" rel="noopener">Pay $${amount} →</a>`
      : `<span class="btn ghost pay-off">Pay $${amount}: not open yet</span>`;
    if (!pay.includes(`<!--pay:${amount}-->`)) throw new Error(`pay/index.html: missing $${amount} button`);
    pay = pay.replace(`<!--pay:${amount}-->`, () => button);
  }
  const allReady = used.size === amounts.length;
  pay = pay.replace(slot("pay-pending"), (_, block) => (allReady ? "" : block));
  await writeFile(payFile, pay);

  // Do not send visitors to /pay until the main $300 payment can be taken.
  const serviceFile = join(output, "services/cybersecurity/index.html");
  const service = await readFile(serviceFile, "utf8");
  if (!slot("pay-cta").test(service)) throw new Error("services/cybersecurity: missing pay-cta block");
  await writeFile(serviceFile, service.replace(slot("pay-cta"), (_, block) => (links["300"] ? block : "")));

  console.log(`Payment links: ${used.size} of ${amounts.length} set`);
}
