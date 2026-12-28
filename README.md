# HealOra website

Production publishes the static redesign from the developer package. The HTML pages, `style.css`, `site.js`, and `assets/` at the repository root are the active website. The earlier Next.js application remains in `src/` for reference; it is not the Vercel production build.

## Build and preview

```sh
node scripts/build-static.mjs
python -m http.server 4173 --bind 127.0.0.1 --directory .static-dist
```

Open http://localhost:4173. The build uses Node's standard library and copies only the public website files into `.static-dist/`; it requires no npm install. It then runs the SEO regression checks and fails on broken metadata, internal links, missing assets or sitemap coverage.

## SEO maintenance

All 15 public HTML pages have canonical URLs, unique titles and descriptions, Open Graph/Twitter previews, and linked Organization, WebSite and page structured data. Service pages also describe their Service and breadcrumbs. The two error documents remain `noindex`. Main content and native FAQ details are available without JavaScript.

After changing a page title or adding services, update `scripts/update-seo.mjs` where necessary, run `node scripts/update-seo.mjs`, then build. The metadata updater preserves the body and does not change the sitemap. When adding or removing pages, maintain `sitemap.xml` and the expected page count in `scripts/check-seo.mjs`. Descriptions intentionally summarise visible service content. Do not add invented reviews, credentials, project results, dates or addresses to schema.

The homepage uses responsive WebP images (with the original PNG fallback) and retains its original artwork, layout and dimensions. The 1200 × 630 social preview is `assets/social-preview.jpg`. See [SEO handover](SEO-HANDOVER.md) for deployment verification and remaining search-account work.

For Google ownership verification and sitemap submission through GoDaddy, follow [Search Console setup](SEARCH-CONSOLE-SETUP.md). The recommended Domain property uses a Google-issued DNS TXT record and requires no website code or environment variable.

## Vercel deployment

`vercel.json` overrides the previous Next.js preset with `framework: null`, skips dependency installation, runs the static build, and publishes `.static-dist/`. Keep the Vercel project root at the repository root. The connected project is `healora-website-live` under `ranadanishrana2004-jpgs-projects`.

Directory pages use trailing slashes, and `404.html` supplies the missing-page response. There is no catch-all SPA rewrite. Security headers are retained; unversioned files revalidate so new releases do not leave stale CSS or images. The build output excludes source code, dependency manifests, and configuration.

The canonical site is https://www.healora.org. Deployment does not require DNS or email-record changes. Verify the homepage, all 15 sitemap URLs, navigation, contact form, assets, slash redirects, and an unknown URL after release.

The contact form and Websites & apps page estimator send enquiries to `healora98@gmail.com` through FormSubmit (`https://formsubmit.co/ajax/healora98@gmail.com`). FormSubmit needs a one-time activation: after the first submission it emails an activation link to that inbox, which must be clicked before enquiries are delivered. If sending fails, the page offers pre-filled WhatsApp (`wa.me/447445750757`) and phone fallbacks. That address is also the public contact email, at the owner's request (December 2026). healora.org had no mailbox (no MX record) at that date. Every page also shows floating WhatsApp and call buttons (injected by `site.js`).

## Payment page

`/pay/` has three buttons ($300, $200, $100) that link to Mollie payment links. It is `noindex`, and is not in the menu or the sitemap. No card details touch this site.

To set or change a link, edit `payment-links.json`, paste the Mollie address between the quotes, and commit to `main`. For example: `"300": "https://paymentlink.mollie.com/..."`. The build stops if a link is not an https address on mollie.com, or if two amounts share one link. An empty link shows an inactive button. The "Pay for your audit" button on the cybersecurity page appears once the $300 link is set. After setting a link, open it and check that the amount and currency are right: the build cannot see them.

## Team booking page

`/book/` is for the HealOra team, not for clients. After a phone call, enter the client's details, the agreed time and the client's time zone. The client is emailed a 45-minute Google Meet link from `healora98@gmail.com`, and the meeting goes in that account's calendar. The page is `noindex` and nothing links to it.

The page sends requests to a Google Apps Script web app called "HealOra meeting booker", owned by `healora98@gmail.com`. Its source is in `apps-script/`, which is not published. Changing those files here does nothing until they are pasted into the Apps Script editor and deployed: Deploy > Manage deployments > edit > New version. Edit the existing deployment, because a new one has a different address.

Every request needs the team PIN. To set or change it, open the Apps Script project, then Project Settings > Script Properties, and set `TEAM_PIN` to at least 8 characters. Never put the PIN in this repository. Ten wrong PINs block the page for everyone for 15 minutes; deleting the `WRONG_PINS` property ends the block early.

## Rollback

The production deployment before this change was `896stnzCvS9gy5MBAUxP7zYfGXvX` (Git commit `7eddb4f90a9cdf03722eca1df5f66b6f4cad9eef`). Use Vercel's rollback to that ready deployment if needed, then revert the static-deployment configuration commit in Git before another production push.
