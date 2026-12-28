'use client';

import { create } from 'zustand';
import api from '@/lib/api';
import type { DeliveryZone } from '@/lib/delivery-zones';

interface DeliveryZonesState {
  zones: DeliveryZone[];
  loading: boolean;
  error: string | null;
  load: () => Promise<void>;
  save: (zones: DeliveryZone[]) => Promise<DeliveryZone[]>;
}

export const useDeliveryZonesStore = create<DeliveryZonesState>((set) => {
  let latestLoadRequest = 0;

  return {
    zones: [],
    loading: false,
    error: null,

    load: async () => {
      const requestId = ++latestLoadRequest;
      set({ loading: true, error: null });
      try {
        const { data } = await api.get('/settings/delivery-zones');
        if (requestId !== latestLoadRequest) return;
        set({
          zones: Array.isArray(data?.delivery_zones) ? data.delivery_zones : [],
          error: null,
        });
      } catch {
        if (requestId !== latestLoadRequest) return;
        // A zones read failure must not block POS ordering; the backend stays authoritative.
        set({ error: 'delivery_zones_unavailable' });
      } finally {
        if (requestId === latestLoadRequest) set({ loading: false });
      }
    },

    save: async (zones) => {
      const { data } = await api.put('/settings/delivery-zones', { delivery_zones: zones });
      const saved = Array.isArray(data?.delivery_zones) ? data.delivery_zones : zones;
      latestLoadRequest += 1;
      set({ zones: saved, error: null, loading: false });
      return saved;
    },
  };
});
