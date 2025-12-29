import { useEffect, useRef } from 'react';
import { useVehiclesStore } from '@/store/useVehiclesStore';

export const useVehicleWebSocket = () => {
  const store = useVehiclesStore();
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimeoutRef = useRef<number | null>(null);
  const isMountedRef = useRef(true);
  const reconnectAttemptsRef = useRef(0);
  const maxReconnectAttempts = 10;
  const baseReconnectDelay = 5000;

  const connect = () => {
    if (!isMountedRef.current) return;

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const host = window.location.host;
    const wsUrl = `${protocol}//${host}/ws/vehicles`;

    try {
      console.log('[useVehicleWebSocket] Connecting to:', wsUrl);
      const ws = new WebSocket(wsUrl);

      ws.onopen = () => {
        console.log('[useVehicleWebSocket] WebSocket connected');
        reconnectAttemptsRef.current = 0;
        store.setConnectionStatus('connected');
      };

      ws.onmessage = (event) => {
        if (!isMountedRef.current || !event.data) return;

        try {
          const data = JSON.parse(event.data);
          
          if (data.type === 'vehicles' && Array.isArray(data.vehicles)) {
            const vehicles = data.vehicles;
            const now = Math.floor(Date.now() / 1000);
            const freshVehicles = vehicles.filter((v: any) => {
              const vehicleTimestamp = Number(v.timestamp) || 0;
              return now - vehicleTimestamp < 60;
            });
            store.upsertVehicles(freshVehicles);
            store.setConnectionStatus(freshVehicles.length > 0 ? 'connected' : 'disconnected');
            console.log(`[useVehicleWebSocket] Received ${freshVehicles.length} vehicles`);
          }
        } catch (error) {
          console.error('[useVehicleWebSocket] Error parsing message:', error);
        }
      };

      ws.onerror = (error) => {
        console.error('[useVehicleWebSocket] WebSocket error:', error);
        store.setConnectionStatus('disconnected');
      };

      ws.onclose = (event) => {
        console.log('[useVehicleWebSocket] WebSocket closed:', event.code, event.reason);
        store.setConnectionStatus('disconnected');
        wsRef.current = null;

        if (isMountedRef.current && reconnectAttemptsRef.current < maxReconnectAttempts) {
          const delay = baseReconnectDelay * Math.pow(2, reconnectAttemptsRef.current);
          reconnectAttemptsRef.current++;
          console.log(`[useVehicleWebSocket] Reconnecting in ${delay}ms (attempt ${reconnectAttemptsRef.current}/${maxReconnectAttempts})`);
          
          reconnectTimeoutRef.current = window.setTimeout(() => {
            if (isMountedRef.current) {
              connect();
            }
          }, delay);
        } else if (reconnectAttemptsRef.current >= maxReconnectAttempts) {
          console.error('[useVehicleWebSocket] Max reconnection attempts reached');
        }
      };

      wsRef.current = ws;
    } catch (error) {
      console.error('[useVehicleWebSocket] Error creating WebSocket:', error);
      store.setConnectionStatus('disconnected');
      
      if (isMountedRef.current && reconnectAttemptsRef.current < maxReconnectAttempts) {
        const delay = baseReconnectDelay * Math.pow(2, reconnectAttemptsRef.current);
        reconnectAttemptsRef.current++;
        reconnectTimeoutRef.current = window.setTimeout(() => {
          if (isMountedRef.current) {
            connect();
          }
        }, delay);
      }
    }
  };

  useEffect(() => {
    isMountedRef.current = true;
    store.clear();
    store.setConnectionStatus('disconnected');
    
    connect();

    const cleanupInterval = setInterval(() => {
      if (isMountedRef.current) {
        store.cleanupInactiveVehicles();
      }
    }, 10000);

    return () => {
      isMountedRef.current = false;
      clearInterval(cleanupInterval);
      if (reconnectTimeoutRef.current) {
        clearTimeout(reconnectTimeoutRef.current);
        reconnectTimeoutRef.current = null;
      }
      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch (e) {
          console.warn('[useVehicleWebSocket] Error closing WebSocket:', e);
        }
        wsRef.current = null;
      }
    };
  }, []);
};

