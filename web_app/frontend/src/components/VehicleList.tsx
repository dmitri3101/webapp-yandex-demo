import { useMemo } from 'react';
import { FixedSizeList as List, ListChildComponentProps } from 'react-window';
import { useVehiclesStore } from '@/store/useVehiclesStore';

const ITEM_HEIGHT = 120;

const Row = ({ index, style, data }: ListChildComponentProps) => {
  const vehicle = data[index];
  const selectedVehicle = useVehiclesStore((state) => state.selectedVehicle);
  const selectVehicle = useVehiclesStore((state) => state.selectVehicle);

  if (!vehicle) return null;
  const speedKmh = (vehicle.speed * 3.6).toFixed(1);
  const timestamp = new Date(vehicle.timestamp * 1000).toLocaleTimeString();

  const handleClick = () => {
    if (selectedVehicle === vehicle.alias) {
      selectVehicle(undefined);
    } else {
      selectVehicle(vehicle.alias);
    }
  };

  return (
    <div
      style={style}
      className={`vehicle-card ${selectedVehicle === vehicle.alias ? 'selected' : ''}`}
      onClick={handleClick}
    >
      <div className="vehicle-card__header">
        <span className="vehicle-card__id">{vehicle.station_label}</span>
        <span className="vehicle-status">Активно</span>
      </div>
      <div className="vehicle-card__details">
        <span>Скорость: {speedKmh} км/ч</span>
        <span>Курс: {vehicle.heading.toFixed(1)}°</span>
        <span>
          Lat/Lon: {vehicle.latitude.toFixed(4)}, {vehicle.longitude.toFixed(4)}
        </span>
        <span>Время: {timestamp}</span>
      </div>
    </div>
  );
};

export const VehicleList = () => {
  const vehiclesSize = useVehiclesStore((state) => state.vehicles.size);
  
  const vehicles = useMemo(() => {
    const vehiclesMap = useVehiclesStore.getState().vehicles;
    return Array.from(vehiclesMap.values()).sort((a, b) => {
      if (a.station_id !== b.station_id) return a.station_id - b.station_id;
      return a.alias.localeCompare(b.alias);
    });
  }, [vehiclesSize]);

  if (vehicles.length === 0) {
    return <div className="panel">Нет активных ТС</div>;
  }

  return (
    <div className="panel">
      <h3>🚗 Транспортные средства</h3>
      <div className="virtual-list">
        <List
          height={340}
          itemCount={vehicles.length}
          itemSize={ITEM_HEIGHT}
          width="100%"
          itemData={vehicles}
        >
          {Row}
        </List>
      </div>
    </div>
  );
};

