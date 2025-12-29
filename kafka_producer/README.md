# Kafka Vehicle Data Producer

Скрипт для отправки тестовых данных транспортных средств в Kafka.

## Установка

```bash
pip install -r requirements.txt
```

## Использование

### Базовое использование

```bash
python kafka_vehicle_sender.py
```

### С настройками через переменные окружения

```bash
export KAFKA_BOOTSTRAP_SERVERS=localhost:9092
export VEHICLES_TOPIC=vehicles
export NUM_VEHICLES=20
export INTERVAL_SECONDS=3.0

python kafka_vehicle_sender.py
```

## Параметры

- `KAFKA_BOOTSTRAP_SERVERS` - адрес Kafka брокера (по умолчанию: `localhost:9092`)
- `VEHICLES_TOPIC` - название топика (по умолчанию: `vehicles`)
- `NUM_VEHICLES` - количество транспортных средств (по умолчанию: `10`)
- `INTERVAL_SECONDS` - интервал между отправками в секундах (по умолчанию: `5.0`)

## Формат данных

Скрипт отправляет данные в следующем формате:

```json
{
    "station_id": 1,
    "latitude": 55.7558,
    "longitude": 37.6173,
    "altitude": 150.0,
    "speed": 12.5,
    "heading": 90.0,
    "timestamp": 1234567890
}
```




