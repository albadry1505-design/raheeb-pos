// These expressions use the report aliases o (order), oi (item), b (bill), and bi (bill item).
function discountRatio(subtotal: string, discount: string): string {
  return `COALESCE(
    1.0 - MIN(1.0, MAX(0.0, 1.0 * COALESCE(${discount}, 0) / NULLIF(MAX(${subtotal}, 0), 0))),
    1.0
  )`;
}

const orderRatio = discountRatio('o.subtotal', 'o.discount_amount');
const splitBill = "NULLIF(b.split_group_id, '') IS NOT NULL";
const billQuantityRatio = `CASE WHEN ${splitBill}
  THEN 1.0 * bi.quantity / NULLIF(oi.quantity, 0) ELSE 1.0 END`;

// A split check's saved subtotal can be weighted by the items' tax-inclusive
// totals. Distribute its actual discount over the item subtotal assigned to it.
const splitItemSubtotal = `(
  SELECT SUM(line.subtotal * allocation.quantity / NULLIF(line.quantity, 0))
  FROM bill_items allocation
  JOIN order_items line ON line.id = allocation.order_item_id
  WHERE allocation.bill_id = b.id
    AND COALESCE(line.status, 'active') NOT IN ('cancelled', 'voided', 'void_adjustment')
)`;
const billRatio = `CASE
  WHEN b.discount_amount IS NULL THEN ${orderRatio}
  WHEN b.discount_amount <= 0 THEN 1.0
  WHEN ${splitBill} THEN ${discountRatio(splitItemSubtotal, 'b.discount_amount')}
  ELSE ${discountRatio('COALESCE(b.subtotal, o.subtotal)', 'b.discount_amount')}
END`;

function savedItemTax(snapshotColumn: string): string {
  return `(
    SELECT SUM(CAST(CASE WHEN component.type = 'object'
      THEN json_extract(component.value, '$.amount') END AS REAL))
    FROM json_each(CASE WHEN json_valid(${snapshotColumn}) THEN
      CASE json_type(${snapshotColumn})
        WHEN 'array' THEN ${snapshotColumn}
        WHEN 'object' THEN json_array(json(${snapshotColumn}))
        ELSE '[]'
      END ELSE '[]' END) snapshot
    JOIN json_each(CASE WHEN snapshot.type = 'object' THEN json_extract(snapshot.value, '$.lines') END) line
    JOIN json_each(CASE WHEN line.type = 'object' THEN json_extract(line.value, '$.components') END) component
    WHERE CASE WHEN snapshot.type = 'object' THEN json_extract(snapshot.value, '$.chargeKind') END IS NULL
      AND CASE WHEN line.type = 'object' THEN json_extract(line.value, '$.lineId') END
        GLOB ('line-[0-9]*:' || oi.id)
  )`;
}

function exTaxRevenue(
  ratio: string,
  quantityRatio: string,
  snapshotColumn: string,
  hasDiscount: string,
): string {
  const discountedShare = `((${ratio}) * (${quantityRatio}))`;
  const inclusiveTax = `COALESCE(oi.tax_amount, 0) * ${discountedShare}`;
  return `(oi.subtotal * ${discountedShare} -
    CASE WHEN oi.tax_type = 'inclusive' THEN
      CASE WHEN ${hasDiscount}
        THEN COALESCE(${savedItemTax(snapshotColumn)}, ${inclusiveTax})
        ELSE ${inclusiveTax}
      END
    ELSE 0 END)`;
}

export const orderItemExTaxRevenueSql = exTaxRevenue(
  orderRatio, '1.0', 'o.tax_snapshot', 'o.discount_amount > 0',
);

export const settledItemExTaxRevenueSql = exTaxRevenue(
  billRatio, billQuantityRatio, 'b.tax_snapshot',
  `COALESCE(b.discount_amount, o.discount_amount) > 0
    OR (${splitBill} AND o.discount_amount > 0)`,
);
