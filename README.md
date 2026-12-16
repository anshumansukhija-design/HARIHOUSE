# Hari House

**Har ghar, kai ped.** Hari House is a home-gardening store with a mission to help households grow and care for multiple trees where space allows.

Single-seller development storefront with a responsive browser UI, Node.js API and persistent SQLite catalogue and demo orders. Sample prices are in INR. No checkout provider, customer data, live payments, fulfilment, or public production deployment.

## Run in GitHub Codespaces

In the Hari House GitHub repository, open **Code → Codespaces → Create codespace**. Then run:

```sh
npm test
npm run dev
```

Open port **3000** from the Ports tab and leave forwarding private. Local development uses Node.js 24 and the same commands. No package dependencies or credentials are needed. Data is stored in `data/gardening.sqlite`, outside version control, and survives application restarts within the same workspace.

## What works

- Browse eight products loaded from SQLite; filter by category, and search without signing in.
- Sign in with a local demo shopper account to use the account cart and submit a demo order. The server checks stock, product prices and delivery terms, and safe retries return the same order.
- GitHub Actions is configured to run the integration tests on push and pull request.

## Before a live launch

Replace sample inventory and branding, build product and order management with authenticated admin access, add inventory reservation and customer workflows, then integrate shipping and payments in test mode first. Do not expose this development server to the public: checkout requires a local demo sign-in, not production identity or abuse controls.

## Local catalogue administration

The catalogue is a single-retailer development workspace. Admin routes require a loopback connection and a localhost or 127.0.0.1 host. Use the server and a browser on the same development computer. Keep forwarding private. Regular storefront browsing needs no operator account.

A trusted developer with local database access provisions the first owner in an interactive terminal with `node src/dev-access.mjs owner garden-owner`. Open `http://localhost:3000/admin/login` and enter the generated one-time code. The code expires in five minutes. For optional routine sign-in, open **Store operations → Manage local owner passphrase** within five minutes of owner ticket sign-in. Saving a passphrase ends all owner sessions. Sign in again with the operator name and passphrase. Rotation and local break-glass require a new trusted ticket. Eight failed attempts in a shared 15-minute window temporarily limit passphrase attempts across names; ticket access remains available. First-owner setup and production identity remain open. Protect the local terminal and database as administrator access. Trusted provisioning tickets are displayed only in a terminal, never supplied on the command line. There is no default account or web registration. Sessions expire after one hour and sign-out invalidates the current session.

**Local Admin email label:** After passphrase enrollment, open **Store operations → Manage sign-in setup** shortly after signing in as the owner. An optional email-shaped label can be used instead of the operator name with the same local owner passphrase. This does not verify or contact a mailbox, enable Google, or grant access to a shopper. The operator name remains available for local sign-in and recovery. Updating the label signs out the owner's other local Admin sessions.

**Local owner recovery:** While setting or rotating the passphrase from a
fresh owner-ticket session, select **Generate a one-time recovery code**.
Keep the displayed code offline; only a verifier is saved. A passphrase
set without that option invalidates any previous recovery code. To reset
the passphrase without a ticket, open **Forgot your owner passphrase?**
on local sign-in and use the saved code. Successful recovery signs out
existing owner sessions, clears outstanding owner tickets, uses up the old
code and displays its replacement once. Without a saved code, use the
trusted local ticket path. Nothing is sent to a provider or exposed as a
production recovery service.

**Local staff access:** Within five minutes of a fresh owner sign-in,
open **Admin → Store operations → Manage local staff access**. Add a staff
operator or generate a new five-minute, one-use sign-in code for an enabled
operator. The code appears once; nothing is sent automatically. Disabling
access signs the operator out and clears unused codes. Restoring access
preserves their audit history and requires a new code. This local demo
does not provide hosted staff identities or remote onboarding.

Staff and owners can create and edit drafts, add uniquely identified variants and preview them. Only the owner can publish or unpublish the whole listing. Saving an edit to a published listing starts a private revision. The last published names, care notes, SKU links and prices stay visible until the owner publishes the revision. A listing-wide version check rejects stale saves and publications. Retiring a listing withdraws every variant immediately and retains its working copy and historical orders. The owner can later restore and publish the working copy. SKU identifiers are permanent. The type and care notes apply to all variants; pack, price in paise, parcel weight in grams and shipping class belong to each SKU. Parcel weight may be left unknown. Shipping classes are descriptive only. Recent activity records the operator, change, listing and revision. Stale saves return a conflict and require reopening the listing.

The first start upgrades the existing SQLite database to schema version 2 and maps each existing product to an active single-variant listing with its original ID. Subsequent starts preserve catalogue edits, order lines and draft visibility.

## Synthetic SKU inventory

Open **SKU inventory** in the local admin workspace. Staff can inspect balances and ledger history. Owners can start tracking a SKU with an observed opening count (including zero), receive positive quantities with an optional sample batch reference, or record a signed adjustment. Every entry requires a reason and records its operator, UTC time, quantity change, resulting balance and SKU-specific revision. Correct an error with a compensating adjustment. A stale form must be reopened before recording another movement.

Schema version 3 adds an empty ledger. Existing SKUs start untracked; no opening quantities are inferred from past orders. The low-stock indicator covers 1–5 units, with zero shown separately. Each published product detail shows available demo units only after tracking begins. Movements apply to the stable SKU across catalogue revisions and retirement. Batch references are labels only. Location transfers and physical fulfilment are outside this slice.


## Demo checkout stock holds

Reviewing a demo cart holds its tracked units for five minutes. The review shows a server-calculated subtotal. The shopper can confirm or release the hold and edit the cart. If the price or listing changes before confirmation, the shopper must review again. Expired holds no longer reduce availability; review, confirmation or release can mark expired records without a background worker. Untracked SKUs remain synthetic and are not presented as physical stock.

Confirming a tracked demo purchase records stock consumption and the order in the same SQLite transaction. Repeating an order request with its original key returns the saved order without consuming stock again. Staff can see recorded demo consumption in SKU inventory. Rows are additive and preserve the operator ledger and historical orders. Do not expose this local demo to the public: real reservations require an authenticated or abuse-controlled checkout, operational stock, and approved fulfilment and payment policies.

## Reusable packaging presets

In **Store operations → Reusable templates and rules → Manage packaging presets**, the owner can save a measured packed weight and shipping class once. Staff can apply those settings to a single variant under **Reusable packaging**, after checking they fit. This changes only the working draft; an owner must publish it. Editing or archiving a preset does not change any product that already used it.

## Synthetic PIN delivery rules

In **Admin → Demo delivery rules → Published rule history**, inspect a saved revision and confirm **Copy revision to draft** to replace the working rules. Review and publish the draft separately to change demo quotes. History begins with the published revision present at migration. The local database retains subsequent published revisions, 20 per history page. The operations JSON backup covers the current rule settings only.

After saving draft edits, open **Review changes** to compare added, edited and removed prefixes with the published rules. Check the INR fee, allowed classes and parcel limit, then confirm the reviewed revision. Publishing an empty draft disables all demo delivery.

From local admin, open **Demo delivery rules**. An owner can set a flat rate,
allowed shipping classes, and an optional basket parcel-weight limit per
synthetic prefix. The most specific match wins. Staff can test a draft without
publishing. The demo quote starts at 000000; it does not accept real postal PINs.
Only approved test settings affect the public demo basket. Restricted lines
are identified without removing them. Demo checkout binds and rechecks the
same quote before saving a sample order, and a successful retry returns the
saved fee even when the rules later change. Pack sizes are not parcel weights;
a weight-limited rule blocks items without published parcel measurements.

Signed-in checkout always uses the test PIN. Old drafts saved before this migration
may need to be republished if their previously published shipping fields were
not recorded. No real service area, carriers, tax or payment is configured.

## Demo packing queue and historical tracking

From local admin, open **Demo orders** to filter by status or the short order
reference. Staff and owners can step through placed, packing, packed,
dispatched, and delivered. The system rejects skipped or stale transitions
and records the operator, UTC time and optional internal note. Packing slips
show the saved item names and quantities, not an address or payment record.
Packing updates never change the stock ledger, delivery fee or price snapshot.
The queue includes prior synthetic orders as placed. After physically packing the demo items, staff can open **Demo orders → Mark orders packed in batches**, review up to 15 Packing orders, and confirm together. If any order changed, the entire batch is rejected and staff choose again. This does not dispatch orders or move stock.

For orders placed now, use **My Orders** to see demo progress. Historic demo guest orders are not attached to shopper accounts. Previously issued tracking links still expire on their original schedule; new orders never generate them.
A historic link expires after 30 days and the order number by itself cannot open it. The
secret part of the link stays in the URL fragment rather than a server URL.
Track requests are not cached or indexed, and never include staff notes,
internal identities, customer details or order amounts. Retrying a signed-in checkout returns the original order without sending a message. This is not real dispatch or a carrier integration. No actual
returns, refunds or fulfilment occur.


### Cancel a placed demo order

Open **Admin → Demo orders → Order → Cancel demo order** as the owner.
Enter an internal reason and confirm before anyone starts packing. A
cancellation returns the tracked units to the latest stock balance in the
same transaction, adds an inventory ledger adjustment, and preserves the
original order and stock deduction. Untracked SKUs stay untracked.
Cancelled orders no longer appear in packing lists; recheck older printed
lists before picking. The private buyer tracking page and summary show
Cancelled without exposing the reason. Reports still show original order
values. Nothing ships, no refund or message is sent, and coupon usage
is not reset.

## Demo order support

The private tracking page can open and read cases for items from the matching
demo order. It validates quantity against the saved order line and only
allows damage, wrong-item and missing-item reports after demo dispatch.
Case retries with the same details do not open duplicates. Cases inherit the
original tracking link's expiry. Use synthetic descriptions only.

Staff can filter the local **Order support** queue, start review, post a
shopper-visible reply, and resolve with an explanation. Internal notes and
staff identities stay in the staff view. A case does not cancel an order,
move inventory, approve a return or execute a refund. Nothing is sent by email
or to outside services. A real support launch still needs retention policy,
abuse controls and the approved returns workflow.

## Demo return decisions and refund previews

For a delivered demo order, staff can propose a return on an in-review
damaged or wrong-item case. The quantity is limited to the case and the
unallocated units on that order line. Pending and approved proposals count
against that limit; declining one frees its allocation. The owner can approve
or decline with a shopper-visible explanation. Staff notes stay private.

The preview is the proposed quantity times the order's saved item price.
Delivery and taxes are not included in the preview. No physical return,
stock change, payment reversal or refund is executed. Cases with a pending
return decision cannot be closed until the owner decides.

## Storefront draft editor

The local admin **Storefront editor** controls the homepage heading and
description, search metadata, an optional announcement strip and an optional
banner. The default homepage starts with the catalogue; both promotions are
off. The tree planner remains accessible below the catalogue. CTA destinations
are restricted to existing storefront sections. Text is escaped; arbitrary
HTML, scripts and external URLs are not accepted.

Staff save drafts and see a protected, non-indexable preview with shopping
disabled. Only the owner can publish or restore a previous published version
to the draft. Restoring does not republish. Version checks prevent overwriting
another edit and the activity log records each action.

## Growing guides and sitemap

Staff save plain-text gardening guide drafts and preview them in local admin.
The owner publishes or unpublishes. A guide's slug is fixed at creation and
unpublished URLs return HTTP 404. The public growing guide list contains only
published guides.

Local development is excluded from crawlers by default. A deployment operator
must configure the verified HTTPS canonical origin with HARI_PUBLIC_ORIGIN;
the owner must then enable the automatic sitemap. The app never derives the
origin from a visitor's Host header. The owner can include or exclude product
and guide sections. Admin preview is read-only and doesn't enable indexing.
The app invalidates the XML snapshot when a page is published or unpublished,
rebuilds on the next request, and checks for missed changes every six hours
while the endpoint is being requested. It also supports an owner-only manual
rebuild. No separate polling service or Search Console submission is installed.

The last good XML is retained. It can be used for a routine refresh failure,
but a failed rebuild after a publication or visibility change returns a
temporary error rather than serving outdated eligibility. The generator
enforces protocol size limits; larger catalogues will need sitemap splitting.
Admin, test and private tracking URLs are never included. Robots directives
are not a substitute for access control.

In Admin → Sitemap, the owner can select **Generate sitemap XML** and then
**Download sitemap XML**. This works privately even while public indexing
is off. Without a public origin, the download is named
hari-house-sitemap-demo.xml and uses the reserved example hostname
harihouse.example; do not submit that file. With the approved public
origin, the download is named sitemap.xml. Regenerate if a publication or
sitemap setting changed, so Admin never downloads an outdated file.

## Demo coupons

Owners create or disable fixed-amount or percentage coupons in Admin →
Coupons. Search by code or label, or filter by active, scheduled, expired,
limit reached or disabled. Set an optional UTC start/end time, eligible merchandise minimum,
included/excluded SKUs and total redemption cap. No stacking, customer
accounts or per-customer caps are enabled. The shopper can preview one code
alongside the synthetic PIN quote. The server checks it again when confirming;
only completed demo orders use a redemption. Retries return the saved
discount. The item-only return preview accounts for the saved per-line
discount allocation; partial quantities round down to the paid paise.
In **Admin → Demo coupons → Preview a coupon on a demo basket**, load a
named saved delivery test basket to reuse its synthetic PIN and quantities.
Loading it doesn’t run a quote. You can edit the preview without changing the
saved basket or using a redemption. The preview uses current published prices
and delivery rules. From the coupon editor, **Compare before saving** runs
the saved and proposed settings on one saved basket without changing the
coupon; **Save demo coupon** remains a separate action.
The owner’s **Coupon redemption report** shows recorded redemptions and
original discounts by code over an inclusive India-time date range. It
includes orders later cancelled or returned; it is not a net sales report.
The CSV download includes up to 5,000 matching coupon codes across all
report pages. It contains only coupon codes, counts, currency and amounts.
No payments, real refunds, or external promotion messages are sent.

## Order-message drafts and local SMTP capture

Open Admin → **Order messages** for order confirmation, dispatch, support
and return-decision templates. Editing a template updates only its synthetic
preview. The allowed placeholders are store name, sample order reference,
sample status and the demo disclaimer. Order events never send mail.

For an owner-only loopback test, have a local SMTP capture process listening
on 127.0.0.1 and configure its port with HARI_SMTP_TEST_PORT. The test uses a
fixed reserved sender and recipient, no credentials, and no external relay.
It does not support production SMTP. The run list shows whether the local
capture accepted the sample; it is not a record of delivery to a person.
The SMTP test protocol is scoped to a trusted local capture process.

## Integration settings and readiness

Admin → **Integrations** records non-secret settings for Google sign-in,
GA4, Search Console, production SMTP and Razorpay test mode. Owners can
save settings and record an offline readiness check. Dashboard statuses
distinguish settings present from connected services: a local check does
not verify a provider account, accept payments, send mail, track customers,
or enable sign-in. The storefront does not load outbound provider scripts.

Deployment secrets are referenced by a fixed allowlist of environment
variable names. The application stores neither secret values nor a
browser-facing copy, and reports presence only. Never paste secrets into the
Admin forms. Live connectivity and activation are outside this milestone.
The GA4 event shown is synthetic and is never sent.

## Reusable support replies

In **Store operations → Reusable templates and rules → Manage saved support replies**, the owner can create, edit, archive, and restore generic responses. Staff can copy an active reply into an empty shopper-visible draft on an individual case, personalize it, and explicitly post it. Nothing is posted on selection or copy, existing typed text is not overwritten, and changes to templates never rewrite case history. These are support replies, not external notification templates.

## Local sample customer sign-in

The synthetic OTP flow is off by default. With HARI_DEMO_CUSTOMER_OTP=1,
a loopback browser can open **Demo account** and request a code to the
configured local SMTP capture inbox. No actual customer address or phone
number is accepted. The code expires after five minutes, resends are limited
to one per 30 seconds, and five wrong guesses exhaust a code. The challenge
is single use and the separate shopper session expires after one hour.
Signing out revokes the shopper session. Orders require shopper sign-in. Admin sign-in is separate; real Google and phone OTP are not enabled. This does not associate prior guest orders with a sample profile.

See [Customer identity boundary](docs/customer-identity-boundary.md) for the dormant Google and phone account-linking foundation. It does not enable any sign-in provider.

## Optional verification for signed-in demo checkout

Admin → **Checkout OTP** allows the owner to require a separate sample code
before a demo order is saved. The local customer demo flag and loopback
SMTP capture must be configured. Each code is bound to the signed-in shopper’s active stock hold. The hold's expiry, five-attempt limit and
30-second resend cooldown apply. An already confirmed order can still be
retried safely without a second order or redemption. No phone number,
customer data, SMS or COD provider is used. The policy is off by default.

## Demo order report and CSV export

The local owner can open **Admin → Order report** to review original order
amounts, discounts and saved delivery charges. Filter by inclusive order dates
(India Standard Time, default last 30 days) and current fulfilment status.
Orders without a saved delivery quote still count, but are excluded from the
order-value total. Their delivery charge and order value are blank in the CSV.

**Download orders CSV** exports the same filters, up to 5,000 rows. Shorten the
range or filter by status for larger exports. Staff and guests cannot open or
download the report. The export includes order references, not PINs, customer
details, tracking secrets or staff notes. These amounts are not settlements,
revenues, returns or evidence of payments.

## Printable demo order summaries

Buyers can open **Open printable summary** from their order in **My Orders**. Admin users can reopen the same summary from the order details page,
separate from the packing slip. **Print or save as PDF** opens the browser's
print dialog. The guest view uses the same expiring private tracking token; no
order details are exposed by the page URL alone.

The summary shows the original item names, quantities, prices, discount and
saved delivery charge. An order without a saved delivery quote shows no grand
total. This is a demo summary, not a tax invoice, payment receipt or shipping
label. It omits customer contact details, delivery PINs and staff notes.

## Growing requirements on product pages

Open a listing in the **Admin catalogue → Growing requirements**. Set the
light, watering, placement and mature space needs once for all variants.
Empty fields are hidden. The existing free-form care notes are separate.
Staff can save and preview drafts, but customers only see changes after the
owner publishes the listing. These fields are optional and old listings
are unchanged until edited.

## Add to cart from a product page

Public product pages show **Add to cart** and **View cart**, using the same
browser cart as the homepage. A sold-out product and an Admin preview cannot
add to the cart. Adding an item does not hold stock; the demo checkout
rechecks availability, pricing and delivery rules before confirmation.

## Check demo delivery from a product page

Public product pages include **Check demo delivery** for one unit of the
selected variant. Use a synthetic PIN such as 000000, not a real postal PIN.
The form uses the same published demo rules as the cart, explains ineligible
routes and shows an estimated delivery fee for eligible items. It does not
save the entered PIN, add items or reserve stock. The cart checks the whole
order and recalculates the fee. The private catalogue preview has no checker.

## Browse by light and price

Shoppers can sort the catalogue by price and combine the light filter with
search or category. Only light needs published on active product listings
are available as filter options. Listings without a published requirement
remain visible under **Any light**, and the light filter is hidden if no
published listings specify one. Filtering never changes the cart.

## Product search appearance and sitemap eligibility

In an Admin listing, expand **Search settings** for a variant to set its
search title and description, and preview the saved draft. Leave the title
blank to use the product name. The owner publishes changes with the listing;
unpublished edits do not change the public page or sitemap eligibility.

The indexing checkbox keeps the product visible to shoppers but adds a
noindex instruction and omits the URL from both public and downloadable
sitemaps. Site-wide sitemap and crawl settings still apply. Search engines
choose what to show and when to update it; the preview is illustrative.

## Help & Contact

The **Help & Contact** footer link gives shoppers instructions for demo
orders and delivery checks. **Admin → Help & Contact** can save and preview
an optional business email, international phone number, support hours and
note. The owner publishes changes. With no published contact details, the
page only shows help instructions. Publishing blanks removes old details.
The public page provides contact links, not a sending or calling service.
Use **Review help changes before publishing** to compare saved and published
contact details. Removing the last contact channel is called out before
the owner confirms. Nothing is sent from this screen. Owners can copy
a recorded publication into the draft from **Published Help & Contact
history**. It takes separate review and confirmation to republish.

## Launch readiness

**Admin → Launch readiness** shows the owner a read-only snapshot of demo
catalogue, delivery, published support details, sitemap and OTP settings.
Production work is listed separately and cannot be marked done or enabled
by this screen. A configured setting is not proof of provider verification,
deployment, indexing or operational readiness. No providers are contacted.

## Private catalogue backup

**Admin → Catalogue backup → Download catalogue backup** gives the owner
a versioned JSON file. It contains current and published variants, private
and retired listings, care and search settings, and physical on-hand stock
after confirmed demo orders (but before temporary holds). Untracked stock
is represented as null. The download is not a full SQLite backup and has no
restore/import action. It excludes orders, contact or identity records,
sessions, tokens, provider settings, movement notes and stock history.
Keep these catalogue files private and out of the public repository.

On **Admin → Catalogue backup**, use **Check a backup file** to check a saved
JSON backup. The browser checks its version, required record sections,
duplicate IDs and references, and shows counts plus variant IDs found only
in the file or only in the current catalogue. Nothing from the file is
uploaded or restored. This review does not validate a full database restore
or compare prices and descriptions with their current values.

### Private demo operations backup

Open **Admin → Store operations → Back up demo orders and operations** after
a fresh owner sign-in. The versioned JSON holds a consistent catalogue and
business-data snapshot: saved order amounts and fulfilment, stock movements,
support and returns, and selected shop settings. It can contain internal
notes and operator names. Keep it private and do not commit it to GitHub.

The export is limited to 8 MiB and 5,000 rows per operations section and
fails without downloading a partial file. It excludes photos (separate
ZIP), login and recovery information, provider settings, order tracking
links, temporary holds, and retry keys. It cannot be imported or used as
a full-store restore.

In the same Admin screen, **Check operations backup** opens a saved
operations JSON file in the browser. It checks the version, catalogue
structure, duplicate keys and selected links between orders, stock,
support and coupons. It shows counts, never sends the file to the server
or changes the store, and does not prove recoverability. A recently
signed-in owner can then explicitly choose **Run operations recovery
rehearsal**. Only this step sends the file to the local server. It rebuilds
the saved business records in disposable SQLite memory, verifies integrity
and equality, and returns counts. No previous credentials, retry keys,
tracking links or photos are recovered. The current store is never changed.

After a passing rehearsal, **Inspect verified backup records** shows
searchable orders, saved stock balances and movements, and support and
return statuses directly in Admin. It reads the checked JSON in memory;
it never opens a SQLite upload, displays free-form notes, or changes the
store. Choosing a different file clears the view.

**Download recovered demo copy** rebuilds and
verifies the checked file again and saves a separate, inspection-only
SQLite file (up to 32 MiB). Keep it offline: it can contain internal notes.
It cannot be chosen as the active store, and it does not bring back photos,
accounts or tracking links.

### Rehearse catalogue recovery safely

For local maintenance or CI, run:

    npm run catalogue:rehearse -- /private/path/to/catalogue-backup.json

The rehearsal reconstructs the version-one snapshot in a fresh in-memory
SQLite database, checks integrity and compares the reconstructed catalogue
with the backup. It discards the scratch database and reports counts only.
It does not start a server, create a persistent database, or use the store's
database path, even if a path is set in the environment. It cannot restore
orders, accounts, stock history or settings excluded from catalogue exports.
Admin still has no restore/import button.

From **Admin → Catalogue backup**, choose and check a JSON backup, then click
**Run recovery rehearsal** to do the same in-memory rebuild without the
terminal. The check alone reads the file in the browser. The separate
rehearsal button sends it to the local app for temporary processing. The app
does not save it, overwrite the store, or display the contents. Only the
owner can run the rehearsal. There is still no Admin restore or import.

## Low-stock thresholds and restock view

Under **Admin → SKU inventory**, open a SKU to set its low-stock threshold.
The owner can set a whole number from zero upward, or leave it blank to use
the default of five. Staff can view thresholds and the **Needs restock**
list, which shows published variants with tracked stock at or below their
threshold, including zero. Untracked and unpublished variants are excluded.
Demo orders reduce recorded on-hand stock; temporary holds do not affect
this list. This feature does not send alerts, create purchase orders, or
alter checkout availability.
Restock thresholds are not part of the version-one catalogue backup.

Search inventory by SKU or published product name in either view. **Needs
restock → Download restock CSV** is owner-only and downloads the matching
published products, recorded on-hand units and thresholds. The CSV does not
include stock movement notes, staff details or purchase orders.

## Create private drafts from a CSV

Use **Admin → Bulk draft products** to choose or paste a CSV (up to 100 product rows
and 256 KiB of UTF-8 text), preview it, then create the drafts. Each row creates a new
listing and one SKU. Existing IDs, duplicate rows and invalid fields reject
the batch before anything is saved. Use the example headings in Admin;
prices are in paise and optional weights are in grams. The entire batch is
saved together as private drafts. Publication is a separate owner action.

## Review and publish several drafts together

Under **Admin → Publish draft listings**, the owner can search by listing, SKU or product name, select private listings individually or review all listings shown on the current page (up to 100), and review every variant and price before
publishing. The reviewed revisions are checked again at confirmation.
If any listing changed or no longer passes validation, none are published.
Retired listings and edits to already-published listings stay on the
individual listing workflow. Publishing here changes only the demo
storefront, not deployment or payment settings.

## Editable store policies

**Admin → Store policies** provides blank delivery, returns and privacy
pages for the store's own reviewed wording. The list distinguishes missing
wording, unpublished drafts, and changes to existing publications; Launch
readiness uses the same statuses without implying legal approval. Save and preview changes
privately, then publish or unpublish as the owner. Only published pages
appear in Help, the footer and eligible sitemap URLs. Text is plain and
escaped. No policy wording or legal terms are provided automatically,
and publication does not enable live orders.
Use **Compare published wording and saved draft** to check what shoppers
see against the saved change. The owner can confirm publication there;
opening the comparison doesn’t publish anything. **Published policy history**
records new publications and retains the wording already published when
history begins. Owners can copy any recorded version into the draft;
republishing still requires a separate confirmation. From **Store policies**,
a recently signed-in owner can download a private JSON copy of drafts,
published wording and recorded history. Keep it offline; the backup is
export-only, and wording can be copied back into drafts manually.

## Account cart

Shoppers can add products from the shop or product page after signing in
to a local demo shopper profile. The basket follows that profile across
browsers. Guest/device baskets are never copied automatically. A stale
quantity change is rejected so it cannot overwrite another session's
change; withdrawn products can still be removed. The cart can quote
delivery with a synthetic PIN without reserving stock. **Review demo
checkout** creates a short-lived stock hold owned by that account. Another
browser signed in as the same demo shopper can resume or release it.
Confirmation verifies the revision and current terms, saves one
account-owned demo order, and clears that reviewed cart in the same
operation. The account cart displays the latest confirmation. Use **My Orders** for order history and item support. Anonymous checkout, stock hold, and checkout-code routes are not served. Legacy synthetic orders can still be constructed in isolated test fixtures for regression coverage.

## Saved items

Sign in to a local demo shopper profile and choose **Save for later** on a
public product page. **Saved items** follows the profile across browsers.
Each profile can save up to 50 products. A withdrawn item remains removable
without showing its unpublished details. Browser-only lists from older
builds are not attached to an account. Saving does not affect stock, cart
or checkout. No live customer identity is enabled.

## Save a planting plan

**Plan your trees → Open my planting plan** lets shoppers record, edit or
remove up to 12 spots. Each spot has a space type, a personal planning status
and an optional note. Plans stay in the current browser and do not create
an order, recommend species or certify that a tree fits a specific site.

## Resume a demo checkout

A reviewed basket can resume after refreshing the same browser tab. If a
confirmation may have gone through, the shopper can retry the same order
key; the server either returns the existing order or checks the same hold.
The app never automatically confirms an order on refresh and does not save
the OTP itself. Prices, stock, delivery and OTP requirements are still
enforced by the server. Recovery does not transfer to another device.

## Cash-on-delivery simulation

**Admin → Demo payment** lets the owner offer a cash-on-delivery simulation
in demo checkout. It is off by default and needs a valid synthetic delivery
quote. The reviewed payment choice is fixed for the stock hold and saved on
the demo order. Switching the feature off stops new COD simulations but does
not alter existing orders. This is not live COD, does not collect money or
ship anything, and has no effect on the separately controlled checkout OTP.

Under **Admin → Checkout OTP**, an enabled policy can cover either all demo
orders (the existing default) or cash-on-delivery simulation only. The
server checks the payment choice in the saved hold, not a new choice sent
when confirming. Changing the scope invalidates existing sample codes.
Delivery eligibility and the separate Demo payment toggle still apply.
This does not send SMS, verify a phone number or activate live COD.

Filter **Admin → Demo orders** and **Order report** by the saved demo
payment choice, alongside existing fulfilment, search or date controls.
The owner-only order CSV includes a **Demo payment choice** column and uses
the same filters. Simulated COD labels do not indicate a payment due or received.

## Batch packing list

**Admin → Demo orders → Build a batch packing list** lets staff choose up
to 15 placed or packing demo orders. It combines quantities by SKU and lists
each order's quantities separately for splitting the picked stock. The
private print/PDF view contains no prices, customer details, shipping labels
or payment information. Generating it does not move orders to another
stage or alter stock.

## Browse by planting space

In a listing's **Growing requirements** editor, staff can set planting
space tags: yard or planting ground, balcony or terrace, and shared
planting area. Tags affect all variants after the owner publishes the
listing. An untagged product is not included in a space-filtered result.
The planner links to these filtered results by space type only; spot names
and notes never leave the plan. Tags support discovery, not confirmation
that an item is suitable for a particular site.

On a product page, **Save as a planting idea** opens **My planting plan**
so you can choose where to save it. Each spot can hold up to four different
ideas. They follow the signed-in demo shopper profile and do not affect the cart, stock, or
Saved items. If a product is withdrawn it remains removable and is shown
as no longer listed, without the old product details.

Planting spots, notes and ideas are saved server-side to the signed-in
demo shopper profile, not to browser storage. A new session for the same
profile sees the same plan; a different profile cannot read or change it.
Old browser-only plans are not attached automatically. Demo profiles use
the local test inbox only; do not enter real personal information.
The signed-in cart and checkout are account-owned. Full history for new account orders is available in My Orders; older guest orders are not attached automatically.

## Product photos

In the listing editor, expand **Product photo** for a variant. Choose a
JPEG, PNG or WebP and add a short accessibility description. The browser
resizes and re-encodes the photo for the store. Staff can save or remove
draft photos; only owner publication makes the new image or removal
visible. The storefront uses the original illustration when no photo is
published. Photo files are not included in the version-one catalogue JSON
backup. Under **Admin → Catalogue backup → Download product photo backup**,
the owner can save a separate ZIP of the JPEGs stored by Hari House.
The ZIP includes `draft/` and `published/` files named by SKU and a versioned
`manifest.json` with their listing IDs and accessibility descriptions.
It caps downloads at 32 MiB and 1,000 variants with photos; it never returns
a partial export. If no photos are stored, it contains only the manifest.
Keep both backups private and keep your original authorised photos separately.
The photo ZIP is a read-only export, not an import or a recovery rehearsal.

### Before-packing cancellation requests

A buyer can use the private tracking link to request cancellation once while the demo order is Placed. Refreshing tracking only reads the current status. An owner can approve or decline on the matching Admin order. Packing may proceed while review is pending; starting packing closes the request. Direct owner cancellation also resolves a pending request. Only completed cancellation credits tracked demo stock. Decisions are visible on the tracking page without internal notes or operator identities. No refunds or outbound messages are generated.

## Store operations

Open **Admin → Store operations** for tasks available to the signed-in role. The [owner operations launch gate](docs/store-operations-gate.md) maps routine business tasks to their in-app paths, acceptance exercises and remaining gaps.

### Demo item cancellation

In **My Orders**, open a placed order and choose an item under **Cancel part of this order** to read its checkout conditions and request a quantity. One item request is available per order and at least one unit must remain. Older items qualify only when their original conditions were recorded.

In **Admin → Demo orders → Pending cancellation requests**, open the order to review the selected SKU, quantity and original wording. An owner can approve or decline. Packing or cancelling the whole order closes an outstanding item request. An approval reduces the packing and return quantities and restores only stock deducted for those units. The receipt keeps its original quantities, coupon, delivery charge and total. No refund is calculated or issued.

### Larger incoming deliveries

In **Admin → SKU inventory → Receive a batch of stock → Upload a larger receipt CSV**, download the sample and replace its rows with published, tracked SKUs and positive whole quantities. The file must be UTF-8, at most 16 KiB, with the header `sku,quantity` and 1–100 data rows. Use each SKU once and omit blank rows. Enter a reason and, optionally, one batch reference for the delivery.

Review all projected balances, then confirm within ten minutes in the same owner session. If a selected listing or its recorded stock changes, review the entire file again. Manual entry supports up to 15 SKUs. Record opening counts separately for untracked stock.

### Blank stocktake worksheets

In **Admin → SKU inventory → Review counted stock → Stocktake worksheets**, search by SKU or published product name. Download each batch separately. Each UTF-8 file contains up to 100 currently tracked, published SKUs, ordered by SKU, with an empty count for every row. Eligibility is checked again at download time.

Fill in the physical counts, including zero where applicable. Delete any rows you did not count. Choose the upload that matches the download.

- **Download protected worksheet** includes a third column, `worksheet_marker`. Keep its value beside the original SKU. Use **Upload a protected worksheet** within four hours in the same owner session. A stock movement, order consumption or listing version change on any submitted row invalidates the file. If the check fails or the server restarts, download a fresh worksheet and recount. Upload each batch separately.
- **Download this blank worksheet** uses the manual `sku,counted_units` format. Use **Upload physical counts CSV**. Changes that happened before review are undetectable in this format.

Review the proposed adjustments and confirm within ten minutes. Confirmation checks the reviewed stock, listing versions and active holds again before recording any adjustment.
