# Zoho ERP and Tally stock

**Blastline India · 27 November 2026**

The same products are kept in Tally (the stock master) and in Zoho ERP. They were copied from Tally into Zoho on 20 May 2026. A product is the same item in both systems only when Zoho stores that product’s Tally id. Tally has not been changed.

## Now

| | Count |
|---|---:|
| Matched in both systems | 3,001 |
| Active Zoho products still unmatched | 159 |
| Tally stock items with no Zoho product | 205 |
| Inactive Zoho products whose Tally item is gone | 130 |

Tally has 3,206 stock items in the current file, company **BLASTLINE INDIA PVT LTD - (2026-27)**.

## Done

- Empty SKU, part number, country of origin, and HSN were copied from Tally into Zoho where Zoho was blank. Existing Zoho values were left as they were. **12 SKUs** could not be copied because another Zoho product already uses them.
- **37** products created after May were linked to the matching Tally item. The 1" blast hose was not linked: same name, different SKU (Zoho HB160204JF, Tally HB160402JF).
- **130** products whose May Tally id is no longer in the Tally file were marked inactive. **87** of those are export copies, named with a trailing “ E”. They were not pointed at a similarly named product that is still in Tally, because that product is already linked to a different Zoho item.
- **Moisture Separator 1-1/4" E** is still active. Zoho would not inactivate it because it is part of a kit.

Selling price, category, tax, and cost were not copied. This Tally file has no standard selling price. Invoices and bills were not checked.

## Still open

1. Choose which product keeps each of the 12 SKUs below.
2. Decide whether to create the **205** Tally-only items in Zoho, or leave them out.
3. Decide the **159** active Zoho products that still have no current Tally item, including the blast hose.
4. **310** matched products still disagree on a filled field, mostly name (154) and SKU (102). Example: Airless Spraymaster 45:1 Ball Guide (2) is PSX451004 in Zoho and PSX45004 in Tally. Those were not overwritten.

| Zoho product still missing the SKU | SKU already used elsewhere |
|---|---|
| Appollo Inner Lens | SH60LIJI |
| Appolo 60 Outer Middle Lens (0.5mm) | SH60LOJI |
| Appolo 600 Outer Lens | SH60LOJI |
| Blast Machine Automatic 300 Ltr (W/o Screen & W-Co) | BL300ATG1AX1 |
| Chicago FE Coupling 1/2" 2Lug (China) | CCFE08YC |
| Double Bolt Hose Clamp with Safety Claws 3/4" | D2BH12TU |
| Graco Strainer (181072) | PG181072 |
| Graco Suction Tube Thread Type | PG197682 |
| Hose Coupling 1-1/2" Cast Iron CQT3 | CQT24ER |
| Moisture Separator 1-1/2" | BS2050A0 |
| Quick Coupling ME 3/8" Brass | QCME06AH |
| RPB Astro Helmet | CCFE16TU |

SH60LOJI is on two of these products. CCFE16TU is on both the Chicago coupling and the RPB Astro Helmet.
