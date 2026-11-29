# carrot shop
Digital-art shop on Cloudflare Workers: D1 for orders, KV for profile, images and paid files (no R2 needed), Razorpay payments.

1. `npm test`
2. Once: `npx wrangler d1 execute carrot-db --remote --file schema.sql`
3. `npm run deploy` (existing secrets are kept)
4. Secrets: `npx wrangler secret put RAZORPAY_KEY_ID` (also RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET)
5. Razorpay webhook: `/api/payments/webhook`, events payment.captured and payment.failed

Limits: paid files up to 20 MB; a buyer's download link is shown after payment in the same browser.
