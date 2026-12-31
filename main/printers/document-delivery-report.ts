import { parseDbTimestamp } from '../db';
import {
  getCurrencyFractionDigits,
  getCurrencySymbol,
  resolveRegionalSnapshot,
} from '../countries';
import { printLabel } from '../print/print-labels.generated';
import type { ThermalPrinterCapabilities } from '../../shared/print/thermal-capabilities';
import type { RasterSemanticLineGroup } from '../../shared/print/raster';
import { thermalDisplayWidth } from '../../shared/print';
import { displayCellWidth } from '../../shared/print/width';
import type { PrinterCutMode } from './profiles';
import {
  buildEscPos,
  formatCurrency,
  normalizeThermalText,
  resolveCurrencyPrefix,
  rightAlign,
  safePrinterText,
  wrapText,
  type PrintWarning,
} from './formatting-helpers';
import type {
  DeliveryReportData,
  DeliveryReportPaymentStatus,
} from '../services/delivery-report';

function paymentStatusLabel(status: DeliveryReportPaymentStatus, language: string): string {
  switch (status) {
    case 'paid':
      return printLabel(language, 'print.deliverySlip.paid');
    case 'partial':
      return 'دفع جزئي';
    case 'refunded':
      return printLabel(language, 'print.deliverySlip.refunded');
    case 'partially_refunded':
      return printLabel(language, 'print.deliverySlip.partiallyRefunded');
    default:
      return 'غير مدفوع';
  }
}

function pushCenteredLines(
  lines: string[],
  text: string,
  columns: number,
  capabilities?: ThermalPrinterCapabilities,
  bold = false,
): void {
  const safe = normalizeThermalText(safePrinterText(text), capabilities);
  for (const line of wrapText(safe, columns)) {
    lines.push(bold ? `{CENTER}{BOLD}${line}{/BOLD}{/CENTER}` : `{CENTER}${line}{/CENTER}`);
  }
}

function pushLabelValue(
  lines: string[],
  label: string,
  value: string,
  columns: number,
  capabilities: ThermalPrinterCapabilities | undefined,
  options: { financial?: boolean; bold?: boolean; rasterGroups?: RasterSemanticLineGroup[] } = {},
): void {
  const normLabel = normalizeThermalText(safePrinterText(label), capabilities);
  const normValue = normalizeThermalText(safePrinterText(value), capabilities);
  const financialPrefix = options.financial ? '{FINANCIAL}' : '';
  const openBold = options.bold ? '{BOLD}' : '';
  const closeBold = options.bold ? '{/BOLD}' : '';
  const lineIndex = lines.length;
  let formattedLine: string;

  if (thermalDisplayWidth(normLabel) + 1 + thermalDisplayWidth(normValue) <= columns) {
    formattedLine = normLabel + rightAlign(normValue, columns - thermalDisplayWidth(normLabel));
    lines.push(`${financialPrefix}${openBold}${formattedLine}${closeBold}`);
  } else {
    for (const part of wrapText(normLabel, columns)) {
      lines.push(`${financialPrefix}${openBold}${part}${closeBold}`);
    }
    for (const part of wrapText(normValue, columns)) {
      lines.push(`${financialPrefix}${openBold}${rightAlign(part, columns)}${closeBold}`);
    }
    formattedLine = `${normLabel} ${normValue}`;
  }

  if (options.rasterGroups && lines.length > lineIndex) {
    options.rasterGroups.push({
      groupId: `delivery-report-lv-${lineIndex}`,
      lineIndex,
      lineCount: lines.length - lineIndex,
      sourceLines: [formattedLine],
      sourceControlLines: [lines[lineIndex]],
      sourceLayouts: [
        {
          kind: 'financial-summary',
          columns: [
            { text: normLabel, align: 'left' },
            { text: normValue, align: 'right' },
          ],
        },
      ],
      ...(options.financial ? { financial: true, financialSourceLines: [true] } : {}),
    });
  }
}

export interface DeliveryReportDocumentResult {
  lines: string[];
  rasterGroups: RasterSemanticLineGroup[];
  language: string;
  columns: number;
  cutMode: PrinterCutMode;
}

export function buildDeliveryReportDocumentLines(
  report: DeliveryReportData,
  settings: Record<string, string>,
  printer?: {
    columns?: number;
    cutMode?: PrinterCutMode;
    capabilities?: ThermalPrinterCapabilities;
    language?: string;
  },
): DeliveryReportDocumentResult {
  const columns = printer?.columns || 48;
  const cutMode = printer?.cutMode ?? 'full';
  const language = printer?.language || 'ar';
  const capabilities = printer?.capabilities;

  const snapshot = resolveRegionalSnapshot(settings);
  const currency = snapshot.currency;
  const fractionDigits = getCurrencyFractionDigits(currency);
  const factor = 10 ** fractionDigits;
  const locale = snapshot.locale;
  const tz = snapshot.timezone;
  const prefix = resolveCurrencyPrefix(
    getCurrencySymbol(currency, locale),
    false,
    capabilities,
    false,
    currency,
  );
  const formatAmount = (cents: number): string =>
    formatCurrency((Number(cents) || 0) / factor, prefix, locale, false, fractionDigits);

  const formatDateTime = (iso: string): string => {
    try {
      const parsed = parseDbTimestamp(iso);
      if (Number.isNaN(parsed.getTime())) return iso;
      return parsed.toLocaleString('en-US-u-nu-latn', { timeZone: tz });
    } catch {
      return iso;
    }
  };

  const formatTimeOnly = (iso: string): string => {
    try {
      const parsed = parseDbTimestamp(iso);
      if (Number.isNaN(parsed.getTime())) return '';
      return parsed.toLocaleTimeString('en-US-u-nu-latn', {
        timeZone: tz,
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return '';
    }
  };

  const bar = '='.repeat(columns);
  const dash = '-'.repeat(columns);
  const lines: string[] = ['{INIT}'];
  const rasterGroups: RasterSemanticLineGroup[] = [];

  if (settings.business_name) {
    pushCenteredLines(lines, settings.business_name, columns, capabilities, true);
  }
  if (settings.business_address) {
    pushCenteredLines(lines, settings.business_address, columns, capabilities);
  }
  lines.push('');

  const modeTitle =
    report.deliveryMode === 'external'
      ? `تقرير ${printLabel(language, 'orders.deliveryModeExternal')}`
      : `تقرير ${printLabel(language, 'orders.deliveryModePrivate')}`;
  pushCenteredLines(lines, modeTitle, columns, capabilities, true);
  if (report.completedOnly) {
    pushCenteredLines(lines, '(الطلبات المكتملة فقط)', columns, capabilities);
  }
  lines.push('');

  lines.push(bar);
  if (report.businessDayNumber !== null) {
    pushLabelValue(
      lines,
      'اليوم:',
      `#${report.businessDayNumber}`,
      columns,
      capabilities,
      { rasterGroups },
    );
  }
  if (report.zNumber !== null) {
    pushLabelValue(
      lines,
      'تقرير Z:',
      `#${report.zNumber}`,
      columns,
      capabilities,
      { rasterGroups },
    );
  }
  if (report.businessDate) {
    pushLabelValue(
      lines,
      printLabel(language, 'print.zReport.businessDate'),
      report.businessDate,
      columns,
      capabilities,
      { rasterGroups },
    );
  }
  pushLabelValue(
    lines,
    printLabel(language, 'print.zReport.periodStart'),
    formatDateTime(report.periodStart),
    columns,
    capabilities,
    { rasterGroups },
  );
  pushLabelValue(
    lines,
    printLabel(language, 'print.zReport.periodEnd'),
    formatDateTime(report.periodEnd),
    columns,
    capabilities,
    { rasterGroups },
  );
  pushLabelValue(
    lines,
    'وقت الطباعة:',
    formatDateTime(report.printedAt),
    columns,
    capabilities,
    { rasterGroups },
  );
  lines.push(bar);
  lines.push('');

  if (report.orders.length === 0) {
    pushCenteredLines(lines, printLabel(language, 'print.zReport.none'), columns, capabilities);
    lines.push('');
  } else {
    report.orders.forEach((order, index) => {
      const timeLabel = formatTimeOnly(order.createdAt);
      const orderHead = timeLabel ? `#${order.orderNumber}  ${timeLabel}` : `#${order.orderNumber}`;
      pushLabelValue(
        lines,
        orderHead,
        formatAmount(order.totalCents),
        columns,
        capabilities,
        { financial: true, bold: true, rasterGroups },
      );

      const detailsParts: string[] = [];
      if (order.customerName) detailsParts.push(order.customerName);
      if (order.zoneName) detailsParts.push(order.zoneName);
      if (detailsParts.length > 0) {
        const detailsText = normalizeThermalText(
          safePrinterText(detailsParts.join(' - ')),
          capabilities,
        );
        for (const part of wrapText(detailsText, columns)) {
          lines.push(part);
        }
      }

      if (order.courierName) {
        const courierText = normalizeThermalText(
          safePrinterText(`${printLabel(language, 'orders.deliveryCourier')}: ${order.courierName}`),
          capabilities,
        );
        for (const part of wrapText(courierText, columns)) {
          lines.push(part);
        }
      }

      const feeLabel = `توصيل: ${formatAmount(order.deliveryChargeCents)}`;
      const statusText = paymentStatusLabel(order.paymentStatus, language);
      pushLabelValue(
        lines,
        statusText,
        feeLabel,
        columns,
        capabilities,
        { financial: true, rasterGroups },
      );

      if (order.balanceCents > 0) {
        pushLabelValue(
          lines,
          'المتبقي:',
          formatAmount(order.balanceCents),
          columns,
          capabilities,
          { financial: true, rasterGroups },
        );
      }

      if (index < report.orders.length - 1) {
        lines.push(dash);
      }
    });
    lines.push('');
  }

  if (report.byCourier.length > 0) {
    lines.push(bar);
    pushCenteredLines(lines, 'ملخص المناديب', columns, capabilities, true);
    lines.push(dash);
    for (const courier of report.byCourier) {
      const label = `${courier.courierName} (${courier.orderCount})`;
      pushLabelValue(
        lines,
        label,
        formatAmount(courier.totalCents),
        columns,
        capabilities,
        { financial: true, rasterGroups },
      );
      if (courier.deliveryChargeCents > 0 || courier.pendingCents > 0) {
        const feeText = `توصيل: ${formatAmount(courier.deliveryChargeCents)}`;
        const pendingText =
          courier.pendingCents > 0 ? `متبقي: ${formatAmount(courier.pendingCents)}` : '';
        if (pendingText) {
          pushLabelValue(
            lines,
            pendingText,
            feeText,
            columns,
            capabilities,
            { financial: true, rasterGroups },
          );
        } else {
          lines.push(`{FINANCIAL}${rightAlign(normalizeThermalText(feeText, capabilities), columns)}`);
        }
      }
    }
    lines.push('');
  }

  lines.push(bar);
  pushLabelValue(
    lines,
    'عدد الطلبات:',
    String(report.totals.orderCount),
    columns,
    capabilities,
    { bold: true, rasterGroups },
  );
  pushLabelValue(
    lines,
    'إجمالي التوصيل:',
    formatAmount(report.totals.deliveryChargeCents),
    columns,
    capabilities,
    { financial: true, bold: true, rasterGroups },
  );
  pushLabelValue(
    lines,
    'إجمالي الطلبات:',
    formatAmount(report.totals.orderTotalCents),
    columns,
    capabilities,
    { financial: true, bold: true, rasterGroups },
  );
  pushLabelValue(
    lines,
    'صافي المحصّل:',
    formatAmount(report.totals.netCollectedCents),
    columns,
    capabilities,
    { financial: true, rasterGroups },
  );
  if (report.totals.refundedCents > 0) {
    pushLabelValue(
      lines,
      'المرتجعات:',
      formatAmount(report.totals.refundedCents),
      columns,
      capabilities,
      { financial: true, rasterGroups },
    );
  }
  if (report.totals.pendingCents > 0) {
    pushLabelValue(
      lines,
      'المتبقي غير مدفوع:',
      formatAmount(report.totals.pendingCents),
      columns,
      capabilities,
      { financial: true, bold: true, rasterGroups },
    );
  }
  lines.push(bar);
  lines.push('');

  const sigLabel = normalizeThermalText(
    safePrinterText(printLabel(language, 'print.zReport.operatorSignature')),
    capabilities,
  );
  const sigWidth = displayCellWidth(sigLabel);
  if (columns - sigWidth - 1 >= 8) {
    lines.push(`${sigLabel} ${'_'.repeat(columns - sigWidth - 1)}`);
  } else {
    lines.push(sigLabel);
    lines.push('_'.repeat(columns));
  }
  lines.push('');

  pushCenteredLines(
    lines,
    printLabel(language, 'print.zReport.footer'),
    columns,
    capabilities,
  );
  lines.push('{CUT}');

  return {
    lines,
    rasterGroups,
    language,
    columns,
    cutMode,
  };
}

export function buildDeliveryReportBody(
  report: DeliveryReportData,
  settings: Record<string, string>,
  printer?: {
    columns?: number;
    cutMode?: PrinterCutMode;
    capabilities?: ThermalPrinterCapabilities;
    language?: string;
  },
  warnings?: PrintWarning[],
): Buffer {
  const doc = buildDeliveryReportDocumentLines(report, settings, printer);
  return buildEscPos(
    doc.lines,
    false,
    {
      cutMode: doc.cutMode,
      language: doc.language,
      columns: doc.columns,
      capabilities: printer?.capabilities,
    },
    warnings,
  );
}
