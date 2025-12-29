import { useMemo } from 'react';
import { MapView } from '@/components/MapView';
import { VehicleList } from '@/components/VehicleList';
import { StatsPanel } from '@/components/StatsPanel';
import { ControlsPanel } from '@/components/ControlsPanel';
import { useVehicleWebSocket } from '@/hooks/useVehicleWebSocket';
import { useVehiclesStore } from '@/store/useVehiclesStore';

const App = () => {
  useVehicleWebSocket();
  const status = useVehiclesStore((state) => state.connectionStatus);
  const statusLabel = useMemo(
    () => (status === 'connected' ? '🟢 Подключен' : '🔴 Отключен'),
    [status]
  );

  return (
    <div className="app-shell">
      <header className="app-header">
        <h1>🚗 V2X Traffic Monitor</h1>
        <div className="status-bar">
          <span>{statusLabel}</span>
        </div>
      </header>
      <main className="main-content">
        <aside className="sidebar">
          <StatsPanel />
          <VehicleList />
          <ControlsPanel />
        </aside>
        <MapView />
      </main>
    </div>
  );
};

export default App;

