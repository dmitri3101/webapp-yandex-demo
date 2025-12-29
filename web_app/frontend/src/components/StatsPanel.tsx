import { useMemo, useState, useEffect } from 'react';
import { useVehiclesStore } from '@/store/useVehiclesStore';

export const StatsPanel = () => {
  const vehiclesSize = useVehiclesStore((state) => state.vehicles.size);
  const status = useVehiclesStore((state) => state.connectionStatus);
  const [lastUpdate, setLastUpdate] = useState(() => new Date().toLocaleTimeString());

  const vehicles = useMemo(() => {
    const vehiclesMap = useVehiclesStore.getState().vehicles;
    return Array.from(vehiclesMap.values());
  }, [vehiclesSize]);

  const avgSpeed = useMemo(() => {
    if (vehicles.length === 0) return 0;
    const sum = vehicles.reduce((acc, v) => acc + v.speed, 0);
    return (sum / vehicles.length) * 3.6;
  }, [vehicles.length]);

  useEffect(() => {
    const interval = setInterval(() => {
      setLastUpdate(new Date().toLocaleTimeString());
    }, 1000);
    return () => clearInterval(interval);
  }, []);

  return (
    <div className="panel">
      <h3>📊 Статистика</h3>
      <div className="stat-item">
        <span className="label">Активных ТС:</span>
        <span className="value">{vehicles.length}</span>
      </div>
      <div className="stat-item">
        <span className="label">Средняя скорость:</span>
        <span className="value">{avgSpeed.toFixed(1)} км/ч</span>
      </div>
      <div className="stat-item">
        <span className="label">Статус:</span>
        <span className="value">{status === 'connected' ? '🟢 Онлайн' : '🔴 Оффлайн'}</span>
      </div>
      <div className="stat-item">
        <span className="label">Обновлено:</span>
        <span className="value">{lastUpdate}</span>
      </div>
    </div>
  );
};

