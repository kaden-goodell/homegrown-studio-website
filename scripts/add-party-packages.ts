import 'dotenv/config'
import { SquareClient, SquareEnvironment } from 'square'

/**
 * Register items for the "Party for 10" packages (Kaden, 16 Dec 2026), so the
 * end-of-party checkout is a few taps and Square's reports show parties by
 * package:
 *   - Classic / Signature / Keepsake party (up to 10), each with a Weekend and
 *     a Weeknight price
 *   - Extra party guest: Classic / Signature / Keepsake
 *   - Discount "Party deposit paid online" ($100), tapped once per party
 *
 * Square attaches the location's 9% tax to new items on its own; Kaden is
 * fine with that (16 Dec 2026), so taxes are left as Square sets them.
 * Filed under the "Party" category and tagged "Not on Website"; the site
 * never reads either, so none of this shows online.
 *
 * Idempotent: an item or discount with the same name is left alone (prices
 * are reported so a mismatch is visible). Dry run by default.
 *
 *   npx tsx scripts/add-party-packages.ts           # show what it would do
 *   npx tsx scripts/add-party-packages.ts --apply   # write to live Square
 */

const PARTY_CATEGORY_ID = 'VKKFUVFFGR2OL2WVAW6C6RPY' // "Party"
const NOT_ON_WEBSITE_ID = 'NTTWFECPGKJUBITPMP5JQNP4' // "Not on Website"

const ITEMS: { name: string; description: string; variations: [string, number][] }[] = [
  { name: 'Classic party (up to 10)', description: 'Private party for up to 10 guests with any $15 craft. Add Extra party guest (Classic) for each guest over 10, then the Party deposit paid online discount.', variations: [['Weekend', 40000], ['Weeknight', 30000]] },
  { name: 'Signature party (up to 10)', description: 'Private party for up to 10 guests with any $20 craft. Add Extra party guest (Signature) for each guest over 10, then the Party deposit paid online discount.', variations: [['Weekend', 50000], ['Weeknight', 40000]] },
  { name: 'Keepsake party (up to 10)', description: 'Private party for up to 10 guests with a personalized craft. Add Extra party guest (Keepsake) for each guest over 10, then the Party deposit paid online discount.', variations: [['Weekend', 65000], ['Weeknight', 55000]] },
  { name: 'Extra party guest', description: 'Each guest over the 10 included in a party package. Pick the same tier as the party.', variations: [['Classic', 2000], ['Signature', 2500], ['Keepsake', 3500]] },
]
const DISCOUNT = { name: 'Party deposit paid online', cents: 10000 }

const apply = process.argv.includes('--apply')
const client = new SquareClient({ token: process.env.SQUARE_ACCESS_TOKEN!, environment: SquareEnvironment.Production })
const usd = (c: number | bigint) => `$${(Number(c) / 100).toFixed(2)}`

async function all(type: 'ITEM' | 'DISCOUNT'): Promise<any[]> {
  const out: any[] = []
  for await (const o of await client.catalog.list({ types: type })) out.push(o)
  return out
}

async function main() {
  if (process.env.SQUARE_ENVIRONMENT && process.env.SQUARE_ENVIRONMENT !== 'production') {
    console.error(`SQUARE_ENVIRONMENT is "${process.env.SQUARE_ENVIRONMENT}"; this writes to production only.`)
    process.exit(1)
  }
  const items = await all('ITEM')
  const discounts = await all('DISCOUNT')
  const objects: any[] = []

  ITEMS.forEach((it, i) => {
    const found = items.find((o) => o.itemData?.name === it.name)
    if (found) {
      const prices = (found.itemData?.variations ?? []).map((v: any) => `${v.itemVariationData?.name} ${usd(v.itemVariationData?.priceMoney?.amount ?? 0)}`).join(', ')
      console.log(`exists   ${it.name} (${found.id}): ${prices}`)
      return
    }
    console.log(`create   ${it.name}: ${it.variations.map(([n, c]) => `${n} ${usd(c)}`).join(', ')}`)
    const id = `#item${i}`
    objects.push({
      type: 'ITEM', id,
      itemData: {
        name: it.name, description: it.description, productType: 'REGULAR',
        categories: [{ id: PARTY_CATEGORY_ID }, { id: NOT_ON_WEBSITE_ID }],
        reportingCategory: { id: PARTY_CATEGORY_ID },
        variations: it.variations.map(([n, c], j) => ({
          type: 'ITEM_VARIATION', id: `${id}v${j}`,
          itemVariationData: { itemId: id, name: n, pricingType: 'FIXED_PRICING', priceMoney: { amount: BigInt(c), currency: 'USD' } },
        })),
      },
    })
  })

  const d = discounts.find((o) => o.discountData?.name === DISCOUNT.name)
  if (d) console.log(`exists   ${DISCOUNT.name} (${d.id}): ${usd(d.discountData?.amountMoney?.amount ?? 0)}`)
  else {
    console.log(`create   discount ${DISCOUNT.name}: ${usd(DISCOUNT.cents)} off`)
    objects.push({ type: 'DISCOUNT', id: '#deposit', discountData: { name: DISCOUNT.name, discountType: 'FIXED_AMOUNT', amountMoney: { amount: BigInt(DISCOUNT.cents), currency: 'USD' } } })
  }

  if (!objects.length) { console.log('Nothing to do.'); return }
  if (!apply) { console.log('\nDry run. Re-run with --apply to write to live Square.'); return }

  const r: any = await client.catalog.batchUpsert({ idempotencyKey: `party-packages-${Date.now()}`, batches: [{ objects }] })
  const ids = new Map<string, string>((r.idMappings ?? []).map((m: any) => [m.clientObjectId, m.objectId]))
  // Read back what Square saved.
  for (const o of objects) {
    const id = ids.get(o.id)
    const saved: any = id ? ((await client.catalog.object.get({ objectId: id })) as any).object : null
    if (!saved) { console.error(`  ✗ ${o.itemData?.name ?? o.discountData?.name}: not found after saving`); process.exitCode = 1; continue }
    if (saved.type === 'ITEM') {
      const vs = saved.itemData.variations.map((v: any) => `${v.itemVariationData.name} ${usd(v.itemVariationData.priceMoney.amount)}`).join(', ')
      console.log(`  ✓ ${saved.itemData.name} (${saved.id}): ${vs}; taxes: ${saved.itemData.taxIds?.length ?? 0}`)
    } else console.log(`  ✓ ${saved.discountData.name} (${saved.id}): ${usd(saved.discountData.amountMoney.amount)} off`)
  }
}

main().catch((e) => { console.error('FATAL:', e?.errors ?? e?.body ?? e); process.exit(1) })
