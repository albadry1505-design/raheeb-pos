'use client';

import { useState } from 'react';
import axios from 'axios';
import toast from 'react-hot-toast';
import { Bike, Loader2, Printer, Truck } from 'lucide-react';
import { useTranslations } from 'use-intl';
import api from '@/lib/api';
import { useAuthStore } from '@/store/auth';
import { tenantCan } from '@/lib/permissions';
import { printerService } from '@/lib/printer/PrinterService';
import { Button } from '@/components/ui/button';

type DeliveryMode = 'private' | 'external';

interface DeliveryReportPrintButtonsProps {
  businessDayId?: number;
  closureId?: number;
  date?: string;
  disabled?: boolean;
}

export function DeliveryReportPrintButtons({
  businessDayId,
  closureId,
  date,
  disabled = false,
}: DeliveryReportPrintButtonsProps) {
  const { currentTenant } = useAuthStore();
  const t = useTranslations('dashboard');
  const tOrders = useTranslations('orders');
  const [printingMode, setPrintingMode] = useState<DeliveryMode | null>(null);

  const canPrint =
    tenantCan(currentTenant, 'reports.view') && tenantCan(currentTenant, 'printing.execute');
  const hasScope =
    (typeof businessDayId === 'number' && businessDayId > 0) ||
    (typeof closureId === 'number' && closureId > 0) ||
    Boolean(date && /^\d{4}-\d{2}-\d{2}$/.test(date));

  if (!canPrint || !hasScope) return null;

  const handlePrint = async (mode: DeliveryMode) => {
    setPrintingMode(mode);
    try {
      const payload: Record<string, unknown> = { delivery_mode: mode };
      if (typeof businessDayId === 'number' && businessDayId > 0) {
        payload.business_day_id = businessDayId;
      } else if (typeof closureId === 'number' && closureId > 0) {
        payload.closure_id = closureId;
      } else if (date) {
        payload.date = date;
      }

      const res = await api.post('/reports/delivery-report/print', payload);
      const count = Number(res.data?.orderCount ?? 0);
      const modeLabel =
        mode === 'external' ? tOrders('deliveryModeExternal') : tOrders('deliveryModePrivate');

      if (res.data?.webusb && Array.isArray(res.data.bytes)) {
        await printerService.print(Uint8Array.from(res.data.bytes));
        toast.success(t('deliveryReportPrinted', { mode: modeLabel, count }));
      } else if (res.data?.success) {
        toast.success(t('deliveryReportPrinted', { mode: modeLabel, count }));
      } else {
        toast.error(t('deliveryReportPrintFailed'));
      }
    } catch (err: unknown) {
      const msg = axios.isAxiosError(err)
        ? err.response?.data?.error || err.response?.data?.detail || err.message
        : err instanceof Error
          ? err.message
          : t('deliveryReportPrintFailed');
      toast.error(msg || t('deliveryReportPrintFailed'));
    } finally {
      setPrintingMode(null);
    }
  };

  const isBusy = disabled || printingMode !== null;

  return (
    <div
      data-testid="delivery-report-print-buttons"
      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/30 p-3"
    >
      <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
        <Printer size={14} className="shrink-0" />
        <span>{t('deliveryReportSectionTitle')}</span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={isBusy}
          onClick={() => void handlePrint('private')}
          data-testid="print-private-delivery-report-btn"
          className="h-8 gap-1.5 border-sky-500/40 bg-sky-50/70 text-sky-900 hover:bg-sky-100 dark:bg-sky-950/40 dark:text-sky-200 dark:hover:bg-sky-950/70"
        >
          {printingMode === 'private' ? (
            <Loader2 size={13} className="animate-spin" />
          ) : (
            <Truck size={13} />
          )}
          {t('printPrivateDeliveryReport')}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={isBusy}
          onClick={() => void handlePrint('external')}
          data-testid="print-external-delivery-report-btn"
          className="h-8 gap-1.5 border-amber-500/40 bg-amber-50/70 text-amber-900 hover:bg-amber-100 dark:bg-amber-950/40 dark:text-amber-200 dark:hover:bg-amber-950/70"
        >
          {printingMode === 'external' ? (
            <Loader2 size={13} className="animate-spin" />
          ) : (
            <Bike size={13} />
          )}
          {t('printExternalDeliveryReport')}
        </Button>
      </div>
    </div>
  );
}
