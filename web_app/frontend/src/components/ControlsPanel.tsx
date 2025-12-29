import { useUIStore } from '@/store/useUIStore';

export const ControlsPanel = () => {
  const showTrails = useUIStore((state) => state.showTrails);
  const showSpeed = useUIStore((state) => state.showSpeed);
  const darkMode = useUIStore((state) => state.darkMode);
  const toggleTrails = useUIStore((state) => state.toggleTrails);
  const toggleSpeed = useUIStore((state) => state.toggleSpeed);
  const toggleDarkMode = useUIStore((state) => state.toggleDarkMode);

  return (
    <div className="panel">
      <h3>⚙️ Настройки</h3>
      <div className="controls">
        <label>
          <input type="checkbox" checked={showTrails} onChange={toggleTrails} />
          Показать маршруты
        </label>
        <label>
          <input type="checkbox" checked={showSpeed} onChange={toggleSpeed} />
          Отображать скорость
        </label>
        <label>
          <input type="checkbox" checked={darkMode} onChange={toggleDarkMode} />
          🌙 Темная тема
        </label>
      </div>
    </div>
  );
};

