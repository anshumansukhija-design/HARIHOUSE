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

- Browse eight products loaded from SQLite; filter by category, search, and manage a browser-local cart.
- Submit a demo order. The API checks item IDs and quantities, calculates prices from the database, and saves the order and its item prices in one transaction. Safe retries use the same request key.
- GitHub Actions is configured to run the integration tests on push and pull request.

## Before a live launch

Replace sample inventory and branding, build product and order management with authenticated admin access, add inventory reservation and customer workflows, then integrate shipping and payments in test mode first. Do not expose this development server to the public: demo order creation is intentionally unauthenticated and lacks production abuse controls.
