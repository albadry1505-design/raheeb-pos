#!/usr/bin/env node
/**
 * Idempotent seed script for Raheeb Burger (رهيب برجر).
 *
 * Run with Electron's bundled Node ABI (so better-sqlite3 matches):
 *   PowerShell:
 *     $env:ELECTRON_RUN_AS_NODE=1
 *     .\node_modules\electron\dist\electron.exe scripts\seed-raheeb-menu.cjs [--db path\to\flo.db]
 *
 * Safe to re-run: matches categories by slug/name, products by sku/(name+category),
 * and variants by sku/(product_id+name). Never drops existing orders or custom items.
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const Database = require('better-sqlite3');

const projectRoot = path.resolve(__dirname, '..');
const seedFilePath = path.join(projectRoot, 'seed', 'raheeb-menu.json');

function parseDbPathArg(argv) {
  const idx = argv.indexOf('--db');
  if (idx !== -1 && argv[idx + 1]) {
    return path.resolve(argv[idx + 1]);
  }
  return path.join(projectRoot, 'flo.db');
}

function getTableColumns(db, tableName) {
  return new Set(
    db
      .prepare(`PRAGMA table_info(${tableName})`)
      .all()
      .map((row) => row.name),
  );
}

function main() {
  const dbPath = parseDbPathArg(process.argv.slice(2));
  if (!fs.existsSync(dbPath)) {
    console.error(
      `[seed-raheeb-menu] Database not found at: ${dbPath}\n` +
        'Launch Raheeb Burger once first so migrations initialize the schema, then re-run this script.',
    );
    process.exit(1);
  }

  const seed = JSON.parse(fs.readFileSync(seedFilePath, 'utf8'));
  const db = new Database(dbPath);
  db.pragma('foreign_keys = ON');

  const categoryCols = getTableColumns(db, 'categories');
  const productCols = getTableColumns(db, 'products');
  const hasVariantsTable =
    db
      .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name='product_variants'`)
      .get() != null;
  const variantCols = hasVariantsTable ? getTableColumns(db, 'product_variants') : new Set();

  if (!categoryCols.size || !productCols.size) {
    console.error('[seed-raheeb-menu] Required tables (categories/products) are missing.');
    db.close();
    process.exit(1);
  }

  if (!hasVariantsTable) {
    console.error(
      '[seed-raheeb-menu] Table product_variants is missing. Launch the app once to run latest migrations.',
    );
    db.close();
    process.exit(1);
  }

  const stats = {
    categoriesInserted: 0,
    categoriesUpdated: 0,
    productsInserted: 0,
    productsUpdated: 0,
    variantsInserted: 0,
    variantsUpdated: 0,
    settingsUpdated: 0,
  };

  const runSeed = db.transaction(() => {
    const categoryIdBySlug = new Map();

    // 1. Seed categories (including empty الإضافات category)
    for (const cat of seed.categories) {
      const existing = db
        .prepare(
          `SELECT id FROM categories WHERE (slug = ? OR name = ?) AND deleted_at IS NULL LIMIT 1`,
        )
        .get(cat.slug, cat.name);

      if (existing) {
        db.prepare(
          `UPDATE categories
           SET name = ?, slug = ?, description = ?, color = ?, sort_order = ?, is_active = 1, updated_at = CURRENT_TIMESTAMP
           WHERE id = ?`,
        ).run(cat.name, cat.slug, cat.description, cat.color, cat.sortOrder, existing.id);
        categoryIdBySlug.set(cat.slug, String(existing.id));
        stats.categoriesUpdated += 1;
      } else {
        const id = `raheeb-cat-${cat.slug}`;
        db.prepare(
          `INSERT INTO categories (id, name, slug, description, color, sort_order, is_active, parent_id)
           VALUES (?, ?, ?, ?, ?, ?, 1, NULL)`,
        ).run(id, cat.name, cat.slug, cat.description, cat.color, cat.sortOrder);
        categoryIdBySlug.set(cat.slug, id);
        stats.categoriesInserted += 1;
      }
    }

    // 2. Seed products & Single/Double variants
    for (const product of seed.products) {
      const categoryId = categoryIdBySlug.get(product.categorySlug) ?? null;
      const tagsJson =
        Array.isArray(product.tags) && product.tags.length > 0
          ? JSON.stringify(product.tags)
          : null;

      const existing = db
        .prepare(
          `SELECT id FROM products
           WHERE (sku = ? OR (name = ? AND category_id = ?)) AND deleted_at IS NULL
           LIMIT 1`,
        )
        .get(product.sku, product.name, categoryId);

      let productId;
      if (existing) {
        productId = String(existing.id);
        db.prepare(
          `UPDATE products
           SET category_id = ?, name = ?, sku = ?, description = ?, price = ?, tags = ?, sort_order = ?, is_active = 1, updated_at = CURRENT_TIMESTAMP
           WHERE id = ?`,
        ).run(
          categoryId,
          product.name,
          product.sku,
          product.description ?? null,
          product.price,
          tagsJson,
          product.sortOrder,
          productId,
        );
        stats.productsUpdated += 1;
      } else {
        productId = `raheeb-prod-${product.sku.toLowerCase()}`;
        db.prepare(
          `INSERT INTO products (id, category_id, name, sku, description, price, tags, sort_order, is_active, sale_unit)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 'each')`,
        ).run(
          productId,
          categoryId,
          product.name,
          product.sku,
          product.description ?? null,
          product.price,
          tagsJson,
          product.sortOrder,
        );
        stats.productsInserted += 1;
      }

      for (const variant of product.variants || []) {
        const existingVariant = db
          .prepare(
            `SELECT id FROM product_variants
             WHERE product_id = ? AND (sku = ? OR name = ?)
             LIMIT 1`,
          )
          .get(productId, variant.sku, variant.name);

        if (existingVariant) {
          db.prepare(
            `UPDATE product_variants
             SET name = ?, sku = ?, price = ?, sort_order = ?, is_active = 1, updated_at = CURRENT_TIMESTAMP
             WHERE id = ?`,
          ).run(variant.name, variant.sku, variant.price, variant.sortOrder, existingVariant.id);
          stats.variantsUpdated += 1;
        } else {
          const variantId = `raheeb-var-${variant.sku.toLowerCase() || crypto.randomUUID()}`;
          if (variantCols.has('recipe_multiplier')) {
            db.prepare(
              `INSERT INTO product_variants (id, product_id, name, sku, price, sort_order, is_active, recipe_multiplier)
               VALUES (?, ?, ?, ?, ?, ?, 1, 1)`,
            ).run(variantId, productId, variant.name, variant.sku, variant.price, variant.sortOrder);
          } else {
            db.prepare(
              `INSERT INTO product_variants (id, product_id, name, sku, price, sort_order, is_active)
               VALUES (?, ?, ?, ?, ?, ?, 1)`,
            ).run(variantId, productId, variant.name, variant.sku, variant.price, variant.sortOrder);
          }
          stats.variantsInserted += 1;
        }
      }
    }

    // 3. Apply Raheeb Burger default settings (service_model = hybrid, language = ar, EGP)
    const hasSettingsTable =
      db.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name='settings'`).get() !=
      null;
    if (hasSettingsTable) {
      const defaults = [
        ['service_model', seed.brand.serviceModel],
        ['billing_type', seed.brand.billingType],
        ['language', seed.brand.language],
        ['business_name', seed.brand.businessName],
        ['country', seed.brand.country],
        ['currency', seed.brand.currency],
        ['kot_printing_enabled', seed.brand.kotPrintingEnabled ? 'true' : 'false'],
      ];
      const upsertSetting = db.prepare(
        `INSERT INTO settings (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      );
      for (const [key, value] of defaults) {
        upsertSetting.run(key, String(value));
        stats.settingsUpdated += 1;
      }
    }
  });

  runSeed();
  db.close();

  console.log(`[seed-raheeb-menu] Done seeding ${dbPath}`);
  console.log(JSON.stringify(stats, null, 2));
}

main();
