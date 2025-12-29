import { useEffect, useRef } from 'react';
import { useVehiclesStore } from '@/store/useVehiclesStore';

export const useVehicleStream = () => {
  const store = useVehiclesStore();
  const workerRef = useRef<Worker | null>(null);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    store.clear();
    store.setConnectionStatus('disconnected');
    
    const worker = new Worker(new URL('../workers/dataWorker.ts', import.meta.url), {
      type: 'module'
    });
    
    worker.onmessage = (event) => {
      if (!isMountedRef.current || !event?.data) return;
      
      try {
        const { type, payload } = event.data;
        if (type === 'vehicles') {
          const vehicles = payload?.vehicles ?? [];
          const now = Math.floor(Date.now() / 1000);
          const freshVehicles = vehicles.filter((v: any) => {
            const vehicleTimestamp = Number(v.timestamp) || 0;
            return now - vehicleTimestamp < 60;
          });
          store.upsertVehicles(freshVehicles);
          store.setConnectionStatus(freshVehicles.length > 0 ? 'connected' : 'disconnected');
        } else if (type === 'error') {
          console.error('[useVehicleStream] Worker error:', payload);
          store.setConnectionStatus('disconnected');
        }
      } catch (error) {
        console.error('[useVehicleStream] Error processing message:', error);
        store.setConnectionStatus('disconnected');
      }
    };

    worker.onerror = (error) => {
      console.error('[useVehicleStream] Worker error event:', error);
      store.setConnectionStatus('disconnected');
    };

    worker.postMessage({
      type: 'start',
      payload: { interval: 750, limit: 1500, maxInterval: 5000 }
    });
    workerRef.current = worker;

    return () => {
      isMountedRef.current = false;
      if (workerRef.current) {
        try {
          workerRef.current.postMessage({ type: 'stop' });
          workerRef.current.terminate();
        } catch (e) {
          console.warn('[useVehicleStream] Error cleaning up worker:', e);
        }
        workerRef.current = null;
      }
    };
  }, []);
};

