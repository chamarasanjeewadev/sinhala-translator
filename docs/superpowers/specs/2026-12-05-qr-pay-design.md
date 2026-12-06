# Pay by QR (LankaQR) on /pricing — design

Date: 2026-12-05 · Branch: `feat/qr-pay` (hela-voice-web) + an admin branch · Status: approved by owner 2026-12-05 (open items 2 and 3 answered "Yes, both OK"); item 1 waits on the launch-test screenshots

## Why
Most signups never pay, and many Sri Lankans don't have a card. The owner wants rupee buyers to pay on the spot by scanning a QR with any bank app. Low prices matter here: people will pay Rs 500 where they won't pay Rs 1,700.

## Goals
- On /pricing, rupee buyers can pay any pack by scanning a branded LankaQR with any bank or wallet app, then get their credits straight away.
- A new entry pack: **15 credits = Rs 500 / $2**, in both currencies.
- A Christmas feel on the pricing page through 6 January.
- The owner gets a Telegram alert for every QR purchase and can take credits back and block the account in one step.

## Non-goals
- Automatically matching payments to the bank. Sampath has no API or webhook.
- Changing the mobile app. Apple in-app purchases stay as they are, and the Android app stays free-only.
- Discounts or a "Christmas offer". The owner hasn't set one, and we don't invent prices.

## Anti-goals (failure even if it works)
- Fakes getting large amounts of credits.
- A QR on the site that the bank won't accept.
- Buyers spooked when their bank app shows "Herath" instead of HelaVoice.

## Constraints and facts
- The QRs are the owner's Sampath WePay "Add Amount to QR" codes: fixed-amount LankaQR, payee "Herath", one per price. We added the logo by re-drawing each QR at error correction H. Every branded file decodes, with ZXing and OpenCV, to text identical to the app's QR. Files: `~/OS/businesses/helavoice/outputs/payment-qr/helavoice-rs{500,1700,6700,10000,16650}-qr.png`.
- Each fixed-amount QR carries a reference: the time it was made, in epoch milliseconds. **We haven't tested whether Sampath accepts a second payment on the same QR, or still accepts it days later.** This is a launch gate (see Launch).
- The site can't see the payment. It only knows what the buyer tells it.
- Credits move only through RPCs (`add_credits`, which is idempotent on its key). Admin grants are left out of revenue, and `purchases.provider` currently allows only stripe or apple_iap.
- The `feat/payhere-checkout` worktree already has the rupee/dollar switch and `priceLkr` (uncommitted). `feat/snowfall` has a site-wide December snowfall (uncommitted, another session's work). This change builds on neither: see Approach.

## Approaches considered
1. **Credits on "I've paid", owner checks afterwards, with guards (chosen).** Honest buyers get credits at once, even at night; most payers buy on the day they sign up. The risk is a faker taking one pack. Guards cap that.
2. **Owner approves before credits are added.** No fakes get through, but buyers wait hours at night, which kills "instant".
3. **Match the bank's notification email automatically.** Fully automatic, but we don't know whether WePay sends an email for wallet receipts, or what it contains. Left for later.

## Design

### Packs
- Add `pack_mini` to `CREDIT_PACKAGES`: 15 credits, $2 (200 cents), Rs 500. Every bigger pack stays cheaper per credit (Starter is Rs 28 per credit, against Rs 33 here).
- Stripe checkout, the PayHere price list (if merged later), `/login?buy=`, the JSON-LD offers and the per-credit labels all read `CREDIT_PACKAGES`, so they pick it up automatically.
- The out-of-credits prompt on the dashboard and the home FAQ "starter" both use the cheapest pack, so they'll now show Rs 500 / $2. That's intended: a cheaper first step.
- This branch doesn't have `priceLkr` or the rupee/dollar switch yet (they're on the uncommitted PayHere branch), so this work adds them. The test that every web pack has an App Store pack must exempt `pack_mini`, which is web-only. *(builder check)*
- Promo codes: Stripe accepts any active code on any pack. Before launch, check the live codes. A fixed-amount code at or above $2 must not make `pack_mini` free.

### Pricing page (rupee view)
- The rupee/dollar switch shows when QR pay is on (flag `NEXT_PUBLIC_QR_PAY`, read at build time). Rupees are the default on `/si` or in a Sri Lanka timezone, the same rule as the PayHere branch.
- Each pack card in rupees gets a **"Scan & pay"** button that opens a festive dialog with:
  - the branded QR for that pack (static files in `public/pay-qr/`) and its price;
  - "Pay with any bank app: Sampath, BOC, ComBank, HNB, FriMi, Genie…";
  - "Your app will show the name **Herath**. That's us (HelaVoice)."
  - **On a phone**, where the buyer can't scan their own screen: a "Save QR" button that downloads the PNG, then "open your bank app → Scan → choose from gallery";
  - step 2: a field for the reference number from the bank receipt, then the **"I've paid, add my credits"** button.
- Buyers who aren't signed in go through signup first and come back to the same pack (the `?buy=` pattern already used for Stripe).
- English and Sinhala copy (si dictionary).

### Credits on "I've paid": `POST /api/qr-pay/claim`
- Bearer/cookie auth. Body `{ packageId, reference }`.
- Validation: the pack exists; the reference is 6–30 letters or digits; the account isn't blocked.
- Guards:
  1. The reference is unique across all claims, so the same receipt can't be used twice.
  2. Each account can have only one **unconfirmed** claim. A second one gets "we're checking your last payment" (409).
  3. Only one unchecked claim per **person** (`profiles.normalized_email`), not just per account.
  4. `pack_mini` and `pack_10` (Rs 500 and Rs 1,700) get credits now. `pack_50`, `pack_100` and `pack_150` stay **pending** until the owner approves: "your credits will be added within a few hours".
  5. Once 3 instant claims are unchecked site-wide, new claims go to pending too. *(owner approved 2026-12-05)*
- Credits go through `add_credits` with key `qr_<claim id>`, so a retry can't add them twice. The claim's status is recorded on a new table.
- Rate limit with the existing limiter.

### Data: migration `supabase-migration-2026-12-qr-pay.sql`
- `qr_payment_claims`: `id, user_id, package_id, amount_lkr, credits, reference (unique), status ('granted' | 'pending' | 'confirmed' | 'rejected'), created_at, reviewed_at`. RLS on, owners can read their own rows, writes only through the server or an RPC.
- `purchases.provider` gains `'lankaqr'`. On confirm, admin writes a purchases row so revenue reports count it. The PayHere migration adds `'payhere'` to the same constraint; whichever runs second keeps both.
- Removing credits on reject goes through an admin-only RPC that records the reversal in `credit_transactions`. The credit_transactions type set gets one new value; keep every live value.

### Owner side (hela-voice-admin)
- A Telegram alert for each new claim: user email, pack, Rs amount, reference, time, granted or pending, and a link to `/qr-payments`. The claim route sends it **instantly** through the web app's existing `notifyOwner` (`src/lib/telegram.ts`, already used for payment alerts). *(builder check: changed from the 10-minute job)*
- Admin work branches from admin `main`, not `feat/credit-claims`, so deploying this doesn't also ship credit claims. *(our call)*
- The accounting page currently adds up `amount_cents` as USD. It must split totals by currency, or a rupee row would inflate revenue about 330×. *(builder check)*
- New `/qr-payments` page that lists claims:
  - **Confirm** writes the purchases row.
  - **Approve** (pending) adds the credits and writes the purchases row.
  - **Reject** takes back any credits granted and sets `is_blocked`.
  - Every action uses `assertAdmin()`.

### Christmas feel
- From 1 December to 6 January, by date check:
  - a festive band on /pricing ("Merry Christmas from HelaVoice 🎄", si: "සුබ නත්තලක් 🎄");
  - red and green accents and a small ornament on the "Scan & pay" button and the dialog;
  - a snowflake pattern behind the QR dialog.
- It ends by itself. Site-wide snowfall comes from `feat/snowfall` when that merges; we don't copy it.

### Testing
- Vitest:
  - claim validation and the three guards;
  - the `add_credits` key is stable;
  - pack ladder: per-credit price falls as packs grow, in both currencies;
  - each `public/pay-qr` PNG decodes to its expected payload (store the expected texts as fixtures).
- Playwright (local, stubbed): rupee view → Scan & pay → dialog shows the right QR → submit a reference → credits shown.
- tsc and eslint clean.

## Launch (owner)
1. Before turning on the flag, pay each QR once for real from another account, and the Rs 500 QR again the next day. This tells us whether a fixed-amount QR can be reused and doesn't expire. If either fails, use the static QR (the buyer types the amount) for all packs instead.
2. Apply the migration (we do this), deploy web and admin, set `NEXT_PUBLIC_QR_PAY`.

If the launch test fails, we don't build the static-QR fallback in advance. With a typed amount, a buyer could pay Rs 500 and claim a bigger pack, so the guards would need redesigning. Re-plan then. *(our call)*

## Open: owner to answer (from the builder check)
1. **Matching a claim to a payment.** What does WePay show you for an incoming QR payment, and what does the payer's receipt show? That decides which field the "I've paid" form asks for. Answer it from the launch-test payment's two screenshots.
2. **Limits on fakers.** APPROVED 2026-12-05 and moved into Guards above. It was proposed as:
   - one unchecked claim per person (normalized email), not per account;
   - instant credits only up to Rs 1,700, with Rs 6,700 and above waiting for approval;
   - once 3 instant claims are unchecked site-wide, new ones wait for approval.

   The most a faker can get before you look is then three 60-credit packs.
3. **Terms wording.** APPROVED 2026-12-05. Add to Terms §3, in en and si: "You can also pay in rupees by scanning our bank QR. Credits are added when you submit your payment reference, and we check every payment against our bank record. If no matching payment reaches us, we remove those credits and may suspend the account." On reject, only the claimed credits are removed, not credits bought another way.

## Left to the builder
- Copy wording, the exact festive styling, and dialog layout within the existing design system (`home.css` palette).
- Whether to merge onto `feat/payhere-checkout` later. Both branches touch `pricing-content.tsx` and `constants.ts`; resolve at merge time.
