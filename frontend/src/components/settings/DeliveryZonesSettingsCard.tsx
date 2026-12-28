'use client';

import { useEffect, useState } from 'react';
import { MapPin, Pencil, Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'use-intl';
import toast from 'react-hot-toast';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useConfirm } from '@/hooks/use-confirm';
import { useFormatCurrency } from '@/hooks/useFormatCurrency';
import {
  MAX_DELIVERY_ZONE_NAME_LENGTH,
  type DeliveryZone,
} from '@/lib/delivery-zones';
import { useDeliveryZonesStore } from '@/store/delivery-zones';

interface DeliveryZoneForm {
  id: string;
  name: string;
  price: string;
  is_active: boolean;
}

function generateZoneId(): string {
  const bytes = new Uint8Array(8);
  globalThis.crypto.getRandomValues(bytes);
  return `zone-${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

function emptyForm(): DeliveryZoneForm {
  return {
    id: generateZoneId(),
    name: '',
    price: '',
    is_active: true,
  };
}

function toForm(zone: DeliveryZone): DeliveryZoneForm {
  return {
    id: zone.id,
    name: zone.name,
    price: String(zone.price),
    is_active: zone.is_active,
  };
}

export function DeliveryZonesSettingsCard({ canManage }: { canManage: boolean }) {
  const t = useTranslations('settings');
  const tCommon = useTranslations('common');
  const fmt = useFormatCurrency();
  const { confirm, ConfirmDialog } = useConfirm();

  const zones = useDeliveryZonesStore((s) => s.zones);
  const loading = useDeliveryZonesStore((s) => s.loading);
  const loadError = useDeliveryZonesStore((s) => s.error);
  const load = useDeliveryZonesStore((s) => s.load);
  const save = useDeliveryZonesStore((s) => s.save);

  const [editing, setEditing] = useState<DeliveryZoneForm | null>(null);
  const [editingOriginalId, setEditingOriginalId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [duplicateName, setDuplicateName] = useState(false);

  useEffect(() => {
    void load();
  }, [load]);

  const persist = async (next: DeliveryZone[]) => {
    if (!canManage || loading || loadError) return;
    setSaving(true);
    try {
      await save(next);
      toast.success(t('deliveryZonesSaved'));
    } catch {
      toast.error(t('deliveryZonesSaveFailed'));
    } finally {
      setSaving(false);
    }
  };

  const removeZone = async (zone: DeliveryZone) => {
    if (!canManage || loading || loadError) return;
    const ok = await confirm(t('deleteDeliveryZoneConfirm', { name: zone.name }), {
      destructive: true,
      confirmLabel: tCommon('delete'),
    });
    if (!ok) return;
    await persist(zones.filter((candidate) => candidate.id !== zone.id));
  };

  const toggleZoneActive = async (zone: DeliveryZone) => {
    if (!canManage || loading || loadError || saving) return;
    await persist(
      zones.map((candidate) =>
        candidate.id === zone.id ? { ...candidate, is_active: !candidate.is_active } : candidate,
      ),
    );
  };

  const closeForm = () => {
    setEditing(null);
    setEditingOriginalId(null);
    setDuplicateName(false);
  };

  const submitForm = async () => {
    if (!canManage || !editing || loading || loadError || saving) return;
    const trimmedName = editing.name.trim().replace(/\s+/g, ' ');
    const numericPrice = Number(editing.price);
    if (!trimmedName || !Number.isFinite(numericPrice) || numericPrice < 0) return;

    setSaving(true);
    try {
      let currentZones = zones;
      if (editingOriginalId) {
        await load();
        const latest = useDeliveryZonesStore.getState();
        if (latest.loading || latest.error) return;
        currentZones = latest.zones;
      }
      const existing = editingOriginalId
        ? currentZones.find((zone) => zone.id === editingOriginalId)
        : undefined;
      if (editingOriginalId && !existing) {
        closeForm();
        toast.error(t('deliveryZonesSaveFailed'));
        return;
      }
      const normalizedNameKey = trimmedName.toLowerCase();
      if (
        currentZones.some(
          (zone) =>
            zone.name.trim().replace(/\s+/g, ' ').toLowerCase() === normalizedNameKey &&
            zone.id !== editingOriginalId,
        )
      ) {
        setDuplicateName(true);
        return;
      }
      const nextZone: DeliveryZone = {
        id: existing ? existing.id : editing.id,
        name: trimmedName,
        price: numericPrice,
        is_active: editing.is_active,
      };
      const next = editingOriginalId
        ? currentZones.map((zone) => (zone.id === editingOriginalId ? nextZone : zone))
        : [...currentZones, nextZone];
      await save(next);
      closeForm();
      toast.success(t('deliveryZonesSaved'));
    } catch {
      toast.error(t('deliveryZonesSaveFailed'));
    } finally {
      setSaving(false);
    }
  };

  const loadErrorNotice = loadError ? (
    <div
      role="alert"
      className="mb-4 flex items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200"
    >
      <span>{t('reloadFailed')}</span>
      <Button size="sm" variant="outline" onClick={() => void load()}>
        {t('retry')}
      </Button>
    </div>
  ) : null;

  return (
    <div
      data-setting-section="delivery-zones"
      className="bg-card rounded-xl border border-border p-6"
    >
      <div className="flex items-center justify-between gap-3 mb-1">
        <div className="flex items-center gap-2">
          <MapPin size={20} className="text-muted-foreground" />
          <h2 className="font-semibold text-foreground">{t('deliveryZones')}</h2>
        </div>
        {canManage && (
          <Button
            size="sm"
            data-testid="add-delivery-zone-btn"
            disabled={loading || !!loadError}
            onClick={() => {
              setEditing(emptyForm());
              setEditingOriginalId(null);
              setDuplicateName(false);
            }}
          >
            <Plus size={14} className="me-1" /> {t('addDeliveryZone')}
          </Button>
        )}
      </div>
      <p className="text-sm text-muted-foreground mb-4">{t('deliveryZonesHint')}</p>

      {!editing && loadErrorNotice}

      {zones.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('noDeliveryZonesConfigured')}</p>
      ) : (
        <div className="space-y-2" data-testid="delivery-zones-list">
          {zones.map((zone) => (
            <div
              key={zone.id}
              data-testid={`delivery-zone-row-${zone.id}`}
              className={`flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2 ${
                zone.is_active ? '' : 'opacity-65 bg-muted/30'
              }`}
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <p className="font-medium text-foreground truncate">{zone.name}</p>
                  {!zone.is_active && (
                    <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                      {t('deliveryZoneInactive')}
                    </span>
                  )}
                </div>
                <p className="text-xs text-muted-foreground tabular-nums">
                  {zone.price === 0 ? `${t('deliveryZoneFree')} (${fmt(0)})` : fmt(zone.price)}
                </p>
              </div>
              {canManage && (
                <div className="flex items-center gap-1 shrink-0">
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={loading || !!loadError || saving}
                    onClick={() => void toggleZoneActive(zone)}
                    className="text-xs h-8 px-2"
                  >
                    {zone.is_active ? t('deliveryZoneActive') : t('deliveryZoneInactive')}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={tCommon('edit')}
                    disabled={loading || !!loadError}
                    onClick={() => {
                      setEditing(toForm(zone));
                      setEditingOriginalId(zone.id);
                      setDuplicateName(false);
                    }}
                  >
                    <Pencil size={14} />
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={tCommon('delete')}
                    disabled={loading || !!loadError}
                    onClick={() => void removeZone(zone)}
                  >
                    <Trash2 size={14} />
                  </Button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <Dialog
        open={editing !== null}
        onOpenChange={(open) => {
          if (!open) closeForm();
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {editingOriginalId ? t('editDeliveryZone') : t('addDeliveryZone')}
            </DialogTitle>
            <DialogDescription>{t('deliveryZonesHint')}</DialogDescription>
          </DialogHeader>
          {loadErrorNotice}
          {editing && (
            <div className="space-y-3">
              <label className="block">
                <span className="text-sm text-muted-foreground">{t('deliveryZoneName')}</span>
                <input
                  data-testid="delivery-zone-name-input"
                  value={editing.name}
                  maxLength={MAX_DELIVERY_ZONE_NAME_LENGTH}
                  placeholder={t('deliveryZoneNamePlaceholder')}
                  onChange={(e) => {
                    setEditing({ ...editing, name: e.target.value });
                    setDuplicateName(false);
                  }}
                  className="w-full mt-1 px-3 py-2 text-sm border border-border bg-background rounded-lg"
                />
                {duplicateName && (
                  <span role="alert" className="block mt-1 text-xs text-destructive">
                    {t('deliveryZoneDuplicateName')}
                  </span>
                )}
              </label>
              <label className="block">
                <span className="text-sm text-muted-foreground">{t('deliveryZonePrice')}</span>
                <input
                  data-testid="delivery-zone-price-input"
                  type="number"
                  min={0}
                  step="any"
                  value={editing.price}
                  onChange={(e) => setEditing({ ...editing, price: e.target.value })}
                  className="w-full mt-1 px-3 py-2 text-sm border border-border bg-background rounded-lg tabular-nums"
                />
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input
                  data-testid="delivery-zone-active-checkbox"
                  type="checkbox"
                  checked={editing.is_active}
                  onChange={(e) => setEditing({ ...editing, is_active: e.target.checked })}
                />
                {t('deliveryZoneActive')}
              </label>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={closeForm}>
              {tCommon('cancel')}
            </Button>
            <Button
              data-testid="save-delivery-zone-btn"
              onClick={() => void submitForm()}
              disabled={
                saving ||
                loading ||
                !!loadError ||
                !editing?.name.trim() ||
                editing.price === '' ||
                !Number.isFinite(Number(editing.price)) ||
                Number(editing.price) < 0
              }
            >
              {tCommon('save')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {ConfirmDialog}
    </div>
  );
}
