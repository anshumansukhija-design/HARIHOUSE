# Owner operations launch gate

**Open.** Before taking real orders, the owner must be able to run an ordinary business day and recover access through Admin or the website, without code edits, terminal commands, direct database access or developer intervention. New features, infrastructure changes and maintenance can require developers. Routine operation cannot.

Start at **Admin → Store operations**. The canonical local checks and production blockers are at **Admin → Launch readiness** (`/admin/launch`). Passing a demo exercise is evidence for the local workflow only.

| Operation | In-app acceptance exercise | Gap before launch |
| --- | --- | --- |
| Owner access and recovery | Sign in at `/admin/login` and use a saved local recovery code at `/admin/owner-recovery` to reset the passphrase. Verify that the old code and sessions no longer work. | **Not ready for production.** Routine local sign-in and recovery with a saved code need no terminal. Initial provisioning and recovery without a saved code still require technical access. Production identity remains open. |
| Staff access | As a recently signed-in owner, open `/admin/staff-access`, add a staff operator, issue a one-use code, sign in as staff, then disable access and verify revocation. | Local onboarding and offboarding need no terminal after owner setup. Staff codes are only for the local demo. Hosted identity, permissions and recovery remain unverified. |
| Product publishing | Open a listing in `/admin`, edit a draft and preview it; publish as owner and verify its public page. | Local workflow exists. Verify actual catalogue, prices and role assignments. |
| Stock | In `/admin/inventory`, inspect a SKU, record a receipt or adjustment as owner, and check its ledger and restock state. | Synthetic balances and reservations only. Reconcile real opening counts and operating procedures. |
| Delivery | Draft and publish a rule in `/admin/delivery`; exercise an eligible and an ineligible PIN at checkout. | Synthetic PINs and fees; real coverage and fulfilment unverified. |
| Orders and cancellations | At `/admin/orders`, open a pending request, approve or decline as owner, then verify tracking and stock. | Local packing, tracking and cancellation only. No real carrier or payment action. |
| Support and returns | Submit a case from private tracking; use `/admin/support` and `/admin/returns` to review and decide it. Publish working contact channels from `/admin/help`. | Local cases and refund previews. Real support channels, returns handling and refund execution unverified. |
| Payments and settlement | Check `/admin/demo-payment` and `/admin/reports/orders`; distinguish simulated COD totals from money received. | No live capture, refund or bank reconciliation. Verify merchant settlement and exceptions. Multi-vendor payouts are inapplicable to this single retailer. |
| Design and content | Preview homepage changes in `/admin/storefront`. Publish help, policies and guides from their editors and check the website. | Local editors exist. Approve production content, contact details and permitted design changes. |
| SEO and sitemap | Edit a listing’s search details, then generate and inspect XML at `/admin/sitemap`. | Public origin, domain ownership and search-engine access require verification. |
| Growth and messages | Create a synthetic offer in `/admin/coupons` and check the applicable basket. Preview templates in `/admin/messages`. | Offers are demo-only. Local message capture does not verify production delivery. |
| OTP and integrations | Review `/admin/integrations` and `/admin/checkout-otp`; exercise verification with the local test inbox when configured. | Not production-ready. Environment configuration and local capture setup require technical access. Verify real identity delivery and recovery independently. |
| Backup and restore | Download, check and rehearse a catalogue snapshot in `/admin/catalogue-backup`. | **Not ready for store recovery.** A private operations export adds orders, settings and stock history without account secrets, with a browser-only file checker. Catalogue and operations rehearsals rebuild in memory. A separate inspection-only SQLite copy can be downloaded; no in-app full-store restore. |

For release acceptance, record the build, operator role, outcome and evidence for each exercise. Keep the gate open whenever the owner needs technical help for a routine step or a production dependency is unverified.
