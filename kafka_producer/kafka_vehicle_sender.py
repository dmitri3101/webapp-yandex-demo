#!/usr/bin/env python3

import asyncio
import json
import math
import os
import random
import time
from datetime import datetime
from typing import List

from aiokafka import AIOKafkaProducer


KAFKA_BOOTSTRAP_SERVERS = os.getenv("KAFKA_BOOTSTRAP_SERVERS", "localhost:9092")
VEHICLES_TOPIC = os.getenv("VEHICLES_TOPIC", "vehicles")

MOSCOW_CENTER = {
    "latitude": 55.7558,
    "longitude": 37.6173
}

class VehicleDataGenerator:
    def __init__(self, num_vehicles: int = 10):
        self.num_vehicles = num_vehicles
        self.vehicles = []
        self._initialize_vehicles()
    
    def _initialize_vehicles(self):
        for station_id in range(1, self.num_vehicles + 1):
            vehicle = {
                "station_id": station_id,
                "latitude": MOSCOW_CENTER["latitude"] + random.uniform(-0.1, 0.1),
                "longitude": MOSCOW_CENTER["longitude"] + random.uniform(-0.1, 0.1),
                "altitude": random.uniform(100, 200),
                "speed": random.uniform(0, 16.67),
                "heading": random.uniform(0, 360),
                "timestamp": int(time.time())
            }
            self.vehicles.append(vehicle)
    
    def update_vehicle(self, station_id: int):
        vehicle = self.vehicles[station_id - 1]
        
        speed_change = random.uniform(-1.39, 1.39)
        vehicle["speed"] = max(0, min(33.33, vehicle["speed"] + speed_change))
        
        heading_change = random.uniform(-10, 10)
        vehicle["heading"] = (vehicle["heading"] + heading_change) % 360
        
        update_interval = 5.0
        distance = vehicle["speed"] * update_interval
        
        lat_rad = math.radians(vehicle["latitude"])
        vehicle["latitude"] += (distance * math.cos(math.radians(vehicle["heading"]))) / 111000
        vehicle["longitude"] += (distance * math.sin(math.radians(vehicle["heading"]))) / (111000 * math.cos(lat_rad))
        
        vehicle["timestamp"] = int(time.time())
        
        return vehicle
    
    def get_all_vehicles(self) -> List[dict]:
        for i in range(len(self.vehicles)):
            self.update_vehicle(i + 1)
        return self.vehicles.copy()


async def send_vehicles_to_kafka(producer: AIOKafkaProducer, vehicles: List[dict]):
    for vehicle in vehicles:
        try:
            await producer.send(VEHICLES_TOPIC, vehicle)
            speed_kmh = vehicle['speed'] * 3.6
            print(f"✅ Sent vehicle {vehicle['station_id']}: lat={vehicle['latitude']:.6f}, lon={vehicle['longitude']:.6f}, speed={speed_kmh:.2f} km/h ({vehicle['speed']:.2f} m/s)")
        except Exception as e:
            print(f"❌ Error sending vehicle {vehicle['station_id']}: {e}")


async def main():
    num_vehicles = int(os.getenv("NUM_VEHICLES", "10"))
    interval = float(os.getenv("INTERVAL_SECONDS", "5.0"))
    
    print(f"🚀 Starting Kafka vehicle data producer")
    print(f"   Kafka broker: {KAFKA_BOOTSTRAP_SERVERS}")
    print(f"   Topic: {VEHICLES_TOPIC}")
    print(f"   Number of vehicles: {num_vehicles}")
    print(f"   Update interval: {interval} seconds")
    print()
    
    generator = VehicleDataGenerator(num_vehicles=num_vehicles)
    
    producer = AIOKafkaProducer(
        bootstrap_servers=KAFKA_BOOTSTRAP_SERVERS,
        value_serializer=lambda v: json.dumps(v).encode('utf-8'),
        request_timeout_ms=10000,
        retry_backoff_ms=100,
        metadata_max_age_ms=30000
    )
    
    try:
        await producer.start()
        print("✅ Connected to Kafka")
        print()
        
        while True:
            vehicles = generator.get_all_vehicles()
            await send_vehicles_to_kafka(producer, vehicles)
            print(f"📊 Sent {len(vehicles)} vehicle updates at {datetime.now().strftime('%H:%M:%S')}")
            print()
            await asyncio.sleep(interval)
            
    except KeyboardInterrupt:
        print("\n🛑 Stopping producer...")
    except Exception as e:
        print(f"❌ Error: {e}")
    finally:
        await producer.stop()
        print("✅ Producer stopped")


if __name__ == "__main__":
    asyncio.run(main())

