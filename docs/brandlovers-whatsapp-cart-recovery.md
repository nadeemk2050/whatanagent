# Brand Lovers PK — WhatsApp Cart Recovery Playbook (1 Hour · Next Day · Day 3)

**Goal:** Turn `add_to_cart` / `begin_checkout` drop-offs into paid orders by removing Pakistan's two biggest checkout blockers:
1. **Payment confusion outside Karachi** (Karachi = COD within 2 days; outside Karachi = bank transfer, JazzCash, or EasyPaisa, 2–3 working days).
2. **Replica / authenticity fear** (proving stock is 100% genuine, sealed, and backed by 7-day replacement).

> **Compliance rule:** Always check **Shopify Admin → Orders → Abandoned checkouts** first — **stop immediately** if the customer already placed an order. Send **marketing/discount offers (Touch 2 & Touch 3) ONLY to customers who opted in**; keep Touch 1 strictly helpful/service-oriented.

---

## The 3-Touch Sequence

### Touch 1 — 1 Hour After Abandonment (Helpful Check-In, No Pushy Promo)
**Why it works:** Catches buyers who left because they weren't sure about Karachi vs. outside-Karachi payment, shade choice, or shipping Rs 299.

```text
Assalam-o-Alaikum [First Name] ✨

We noticed you left [Product Name] in your bag on Brand Lovers PK (brandloversofficialpk.com).

Just checking if you needed any help before completing your order:
• Karachi: Cash on Delivery (delivery within 2 days)
• Outside Karachi: Advance payment via Bank Transfer, JazzCash or EasyPaisa (2–3 working days)
• Flat Rs. 299 shipping nationwide

You can finish anytime here: [Checkout URL]
Or reply right here on WhatsApp if you want a shade suggestion or live photo of the box!

— Brand Lovers PK (+92 315 2504604)
```

---

### Touch 2 — Next Day / 24 Hours (Authenticity & Trust Proof — Opted-In Only)
**Why it works:** Directly answers the #1 silent objection in Pakistan (*"Is it original?"*).

```text
Hi [First Name], quick follow-up from Brand Lovers PK 💕

Your [Product Name] is still saved in your cart: [Checkout URL]

Every order ships from our Karachi office (S.I.T.E Area) and comes with:
✅ 100% Original, sealed imported stock (happy to WhatsApp a batch-code photo before dispatch!)
✅ 7-day replacement if damaged, wrong, or expired
✅ 24-hour exchange for unopened items

Reply "PHOTO" if you'd like to see the actual product before confirming, or tap your cart link above to order.
```

---

### Touch 3 — Day 3 (Gentle Urgency + Optional Shipping/Code Nudge — Opted-In Only)
**Why it works:** Gives fence-sitters a clean reason to decide today without training customers to expect huge discounts.

```text
Hi [First Name] 🌸

Just a friendly reminder that [Product Name] in your Brand Lovers PK bag can sell out (most imported batches are limited stock): [Checkout URL]

If you'd like to complete your order today, reply "CONFIRM" here on WhatsApp and our team can help you place it in 30 seconds — COD in Karachi or JazzCash / EasyPaisa / Bank Transfer nationwide.

Need any help? We're right here!
— Brand Lovers PK
```
*(Optional: if your margin allows on carts over Rs 5,000, offer `FREESHIP` to waive the Rs 299 shipping on Day 3.)*

---

## How to Run It Today (Zero Extra Software)

1. Open **Shopify Admin → Orders → Abandoned checkouts** once in the morning and once in the evening.
2. Filter by **Recovery status: Not recovered**.
3. Open the customer's phone number in WhatsApp (`https://wa.me/92...`, replacing leading `0` with `92`).
4. Check whether they opted in to marketing before sending Touch 2 or Touch 3.
5. **Track in a simple sheet:** Messages sent → Replies → Recovered orders (PKR) so you see exact ROI every week.

---

## Automation Upgrade (Once Order Volume Grows)
When you're ready to automate on your WhatAnAgent VPS / WhatsApp Business API:
1. Trigger on Shopify `checkouts/update` webhook (when `phone` is present).
2. Schedule jobs at **+1h**, **+24h**, and **+72h**.
3. Cancel all pending jobs automatically if `orders/create` fires for that `checkout_token` / email / phone.
4. Enforce `opt_in == true` before Touch 2 and Touch 3, plus a hard **STOP / opt-out** handler.
