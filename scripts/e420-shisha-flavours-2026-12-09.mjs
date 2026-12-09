/**
 * Loads the Adalya and Amaren shisha flavours into Explosive 420 (owner request
 * 2026-12-09): each flavour becomes an option of its product with its pack
 * photo (from the brands' own sites), 5 in stock; both products move to the
 * new "shisha" category (migration 20261209200000).
 *
 *   node scripts/e420-shisha-flavours-2026-12-09.mjs <flavours.json> --local        # local stack (creates the products if missing)
 *   node scripts/e420-shisha-flavours-2026-12-09.mjs <flavours.json>                # production dry run
 *   node scripts/e420-shisha-flavours-2026-12-09.mjs <flavours.json> --yes          # writes production
 *
 * flavours.json: { adalya: [{ name, slug, webp }], amaren: [...] } with webp paths
 * relative to the json file. Re-runs are safe: options are matched by name.
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createClient } from '@supabase/supabase-js'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const PRODUCTION_HOST = 'aogdkqczvlffgydgxsmz.supabase.co'
const TENANT = 'explosive420'
const STOCK = 5
const args = process.argv.slice(2)
const [file] = args.filter(a => !a.startsWith('--'))
const LOCAL = args.includes('--local')
const WRITE = LOCAL || args.includes('--yes')

const BRANDS = {
  adalya: { slug: 'adalya-all-varieties', name: 'Adalya Shisha', price: 5000, cover: 'love66',
    description: 'Adalya shisha tobacco. Choose your flavour; each one shows its pack.' },
  amaren: { slug: 'amaren-all-varieties', name: 'Amaren Shisha', price: 4500, cover: 'mint',
    description: 'Amaren shisha tobacco, made in South Africa. Choose your flavour; each one shows its pack.' },
}

function fail(m) { console.error(`e420-shisha: ${m}`); process.exit(2) }
if (!file) fail('usage: <flavours.json> [--local | --yes]')
let url, key
if (LOCAL) {
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0' // the local stack's self-signed certificate
  const env = Object.fromEntries(execFileSync(process.env.SUPABASE_BIN || 'supabase', ['status', '-o', 'env'], { encoding: 'utf8' })
    .split('\n').map(l => l.match(/^([A-Z_]+)="?(.*?)"?$/)).filter(Boolean).map(m => [m[1], m[2]]))
  url = env.API_URL; key = env.SERVICE_ROLE_KEY
  if (!url?.includes('127.0.0.1')) fail('local stack not running')
} else {
  const env = Object.fromEntries(readFileSync(join(ROOT, '.env.local'), 'utf8').split(/\r?\n/)
    .filter(l => l.includes('=') && !l.trim().startsWith('#'))
    .map(l => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()]))
  url = env.VITE_SUPABASE_URL; key = env.SUPABASE_SERVICE_ROLE_KEY
  if (new URL(url).hostname !== PRODUCTION_HOST) fail('not the production project')
}
const db = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false }, global: { headers: { 'x-tenant': TENANT } } })
const must = (label, { data, error }) => { if (error) throw new Error(`${label}: ${error.message}`); return data }
const data = JSON.parse(readFileSync(file, 'utf8'))
const base = dirname(resolve(file))

async function upload(brand, f) {
  const dest = `e420/flavours/${brand}/${f.slug}.webp`
  must(`upload ${dest}`, await db.storage.from('product-images').upload(dest, readFileSync(join(base, f.webp)), { contentType: 'image/webp', upsert: true, cacheControl: '86400' }))
  return db.storage.from('product-images').getPublicUrl(dest).data.publicUrl
}

console.log(`${LOCAL ? 'LOCAL' : WRITE ? 'WRITING PRODUCTION' : 'DRY RUN (production)'}: ${TENANT}`)
for (const [brand, cfg] of Object.entries(BRANDS)) {
  const flavours = data[brand] ?? []
  let product = must(`read ${cfg.slug}`, await db.from('products').select('id, name, product_variants(id, label)').eq('tenant', TENANT).eq('slug', cfg.slug).maybeSingle())
  console.log(`\n${cfg.name}: ${flavours.length} flavours, ${STOCK} each, R${cfg.price / 100}; ${product ? `updating "${product.name}"` : 'product missing'}`)
  if (!WRITE) continue
  if (!product) {
    if (!LOCAL) fail(`${cfg.slug} not found in production`)
    product = must('create', await db.from('products').insert({ name: cfg.name, slug: cfg.slug, price: cfg.price, category: 'shisha', stock_quantity: 0, is_available: true, tenant: TENANT, images: [] }).select('id, name, product_variants(id, label)').single())
  }
  const have = new Map((product.product_variants ?? []).map(v => [v.label.toLowerCase(), v.id]))
  let cover = null
  for (const [i, f] of flavours.entries()) {
    const image = await upload(brand, f)
    if (f.slug === cfg.cover) cover = image
    const row = { product_id: product.id, label: f.name, price: cfg.price, sort_order: i, image_url: image, is_available: true, tenant: TENANT }
    const id = have.get(f.name.toLowerCase())
    if (id) must(`update ${f.name}`, await db.from('product_variants').update(row).eq('id', id).select('id'))
    else must(`add ${f.name}`, await db.from('product_variants').insert({ ...row, stock_quantity: STOCK }).select('id'))
  }
  must(`update ${cfg.name}`, await db.from('products').update({
    name: cfg.name, category: 'shisha', description: cfg.description, is_available: true,
    ...(cover ? { images: [cover] } : {}),
  }).eq('id', product.id).eq('tenant', TENANT).select('id'))
  const after = must('verify', await db.from('products').select('stock_quantity, product_variants(id)').eq('id', product.id).single())
  console.log(`  done: ${after.product_variants.length} flavours, total stock ${after.stock_quantity}`)
}
