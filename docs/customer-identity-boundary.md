# Customer identity boundary

The local sample shopper and Admin login continue to work as before. The standard server does not mount customer provider routes and has no provider connections. A separately constructed HTTPS preview can exercise the callback and sign-out with an injected test client; the running demo does not invoke that preview. A dormant Google flow builder is tested offline. It prepares an OpenID authorization-code request, derives a server-only PKCE verifier, and calls the official library’s exchange and token-verification methods through an injected client. It is used by the optional preview only. See the [Google web-server flow](https://developers.google.com/identity/protocols/oauth2/web-server) and [Node client](https://github.com/googleapis/google-auth-library-nodejs/blob/main/src/auth/oauth2client.ts).

Its tables are separate from sample profiles, baskets, orders, Admin operators, and Admin email labels. Never attach historical guest orders or synthetic profiles to these accounts.

## After a provider validates the proof

- Google identities use the stable subject from the verified token, never the email address. The two documented issuer spellings normalize to the same authority. See [Google OpenID Connect](https://developers.google.com/identity/openid-connect/openid-connect).
- A phone adapter must verify the bound challenge and supply a provider-scoped, stable subject that is not reassigned with the number. Owning a raw phone number is not enough to attach an existing account. If the chosen provider cannot distinguish reassignment, account recovery needs a separate verified factor before access can be granted.
- Sign-in looks up an already-linked identity. Explicit registration can create a customer. Linking a new method requires a fresh authenticated customer session, and an identity cannot replace another method or move across accounts silently.
- A server-generated browser binding, state, and challenge nonce are stored as digests. Intents are short-lived, single-use, and scoped to their provider and action. No customer email, phone number, provider token, or OTP is saved by this component.
- The input to the application boundary is already verified by trusted server code. A flag in a browser payload is **not** verification.

## Session handling after verification

The dormant adapter stores only a digest of the random session token, uses a separate HTTPS-only customer cookie, and never accepts Admin or local demo cookies as live sessions. Sign-in rotates the presented token; another device keeps its own session. Signing out requires the protected store origin and a per-session token, revokes the presented session, and clears pending identity attempts for the same server-owned browser binding. Linking a method checks that the same live session remains active after the provider response arrives. The live cookie uses SameSite=Lax to support the top-level Google return; authenticated writes still require origin and CSRF checks.

## HTTPS preview

The preview must be explicitly mounted by trusted server code using the paired HTTPS server options and a Google client implementation. There is no environment toggle in the standard startup command. The preview accepts only its configured HTTPS host, keeps a private browser-binding cookie for the round trip, validates same-origin POST forms, and redirects to a clean local URL after callback without echoing provider codes or tokens. It is intentionally separate from checkout and Admin. The sign-in preview links to a searchable private cart that reuses demo-cart validation but stores items under the verified preview identity in separate tables. It reserves no stock and creates no orders. Use synthetic provider results in an isolated preview.

## Before enabling real sign-in

Connect the maintained Google OAuth2Client and register the approved HTTPS callback only after the owner authorizes setup. Replace the isolated preview mount with a reviewed production deployment and customer workflow. The caller must supply the protected browser binding, server-only verifier key, explicit purpose, bounded request handling, and a configured client. Confirm signature, issuer, audience, expiry and nonce checks in the provider test environment. Do not persist tokens or start sessions from untrusted claims. For phone, require abuse limits plus a provider that satisfies the identity and reassignment policy above. Wire the tested live-customer session adapter to authenticated routes and live customer-owned records without reusing demo profiles. Add account recovery and broader revocation controls, rate limits, and explicit owner/provider activation gates. Admin provider login requires its own identity validation and grant; it must not share a shopper callback or automatically grant privileges. None of these provider operations are enabled by this milestone.
