from fastapi import FastAPI, HTTPException, Depends, BackgroundTasks, WebSocket, WebSocketDisconnect
from fastapi.templating import Jinja2Templates
from fastapi.staticfiles import StaticFiles
from fastapi.responses import HTMLResponse, FileResponse
from pydantic import BaseModel
from typing import List, Optional, Dict, Any
from datetime import datetime, timedelta
import asyncio
import asyncpg
import redis.asyncio as aioredis
from sqlalchemy.ext.asyncio import create_async_engine, AsyncSession
from sqlalchemy.orm import sessionmaker
from sqlalchemy import select, func, and_, or_
import json
import os
import logging
from pathlib import Path
from models import Base, Vehicle, VehicleRoute, VehicleStats
from aiokafka import AIOKafkaProducer, AIOKafkaConsumer
from aiokafka.errors import KafkaError
from contextlib import asynccontextmanager
logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)
@asynccontextmanager
async def lifespan(app: FastAPI):
    
    global redis_client, kafka_producer, kafka_consumer
    logger.info("🚀 Starting V2X System with Kafka optimization")
    try:
        redis_client = await aioredis.from_url(REDIS_URL)
        active_vehicles_cache.clear()
        await purge_vehicle_cache(redis_client)
        max_retries = 10
        retry_delay = 5
        for attempt in range(max_retries):
            try:
                logger.info(f"🔌 Connecting to Kafka at {KAFKA_BOOTSTRAP_SERVERS}... (attempt {attempt + 1}/{max_retries})")
                kafka_producer = AIOKafkaProducer(
                    bootstrap_servers=KAFKA_BOOTSTRAP_SERVERS,
                    value_serializer=lambda v: json.dumps(v).encode('utf-8'),
                    request_timeout_ms=10000,
                    retry_backoff_ms=100,
                    metadata_max_age_ms=30000
                )
                await kafka_producer.start()
                logger.info(f"✅ Kafka producer started (servers: {KAFKA_BOOTSTRAP_SERVERS})")
                try:
                    metadata = await kafka_producer.client.cluster
                    logger.info(f"📋 Kafka cluster metadata available")
                except Exception as e:
                    logger.warning(f"⚠️ Could not get Kafka metadata: {e}")
                def deserialize_message(m):
                    try:
                        if isinstance(m, bytes):
                            decoded = m.decode('utf-8')
                        else:
                            decoded = str(m)
                        result = json.loads(decoded)
                        logger.debug(f"✅ Deserialized message: type={type(result)}, keys={list(result.keys()) if isinstance(result, dict) else 'N/A'}")
                        return result
                    except json.JSONDecodeError as e:
                        logger.error(f"❌ JSON decode error: {e}, raw (first 200 chars): {str(m)[:200]}")
                        return None
                    except Exception as e:
                        logger.error(f"❌ Error deserializing message: {e}, raw type: {type(m)}, raw (first 200 chars): {str(m)[:200]}")
                        return None
                kafka_consumer = AIOKafkaConsumer(
                    VEHICLES_TOPIC,
                    bootstrap_servers=KAFKA_BOOTSTRAP_SERVERS,
                    group_id="webapp_consumer",
                    value_deserializer=deserialize_message,
                    auto_offset_reset='earliest',
                    enable_auto_commit=True,
                    auto_commit_interval_ms=1000,
                    request_timeout_ms=30000,
                    metadata_max_age_ms=30000
                )
                await kafka_consumer.start()
                logger.info(f"✅ Kafka consumer started (topic: {VEHICLES_TOPIC})")
                try:
                    subscription = kafka_consumer.subscription()
                    logger.info(f"📋 Consumer subscription: {subscription}")
                except Exception as e:
                    logger.warning(f"⚠️ Could not check subscription: {e}")
                await asyncio.sleep(2)
                try:
                    assignment = kafka_consumer.assignment()
                    logger.info(f"📋 Consumer assignment after start: {assignment}")
                    if not assignment:
                        logger.warning("⚠️ Consumer has no partition assignment! This may mean the topic doesn't exist or has no messages.")
                except Exception as e:
                    logger.warning(f"⚠️ Could not check assignment: {e}")
                logger.info("🚀 Starting Kafka consumer task...")
                asyncio.create_task(kafka_consumer_task())
                logger.info("🚀 Kafka integration enabled")
                break
            except Exception as e:
                logger.warning(f"⚠️ Kafka connection attempt {attempt + 1} failed: {e}")
                if attempt < max_retries - 1:
                    logger.info(f"⏳ Retrying in {retry_delay} seconds...")
                    await asyncio.sleep(retry_delay)
                else:
                    logger.error(f"❌ Kafka initialization failed after {max_retries} attempts: {e}", exc_info=True)
                    logger.warning(f"⚠️ Running without Kafka - messages will not be processed")
                    kafka_producer = None
                    kafka_consumer = None
        try:
            async with engine.begin() as conn:
                await conn.run_sync(Base.metadata.create_all)
                logger.info("✅ Database tables created/verified")
        except Exception as e:
            logger.error(f"❌ Database initialization error: {e}", exc_info=True)
        logger.info("🚀 V2X System with Kafka optimization started")
        yield
    except Exception as e:
        logger.error(f"❌ Startup error: {e}", exc_info=True)
        logger.warning("⚠️ Continuing despite startup errors...")
        yield
    finally:
        if redis_client:
            await redis_client.close()
        if kafka_producer:
            await kafka_producer.stop()
        if kafka_consumer:
            await kafka_consumer.stop()
        logger.info("🛑 V2X System with Kafka shutdown")
BASE_DIR = Path(__file__).parent
FRONTEND_DIST = BASE_DIR / "frontend" / "dist"
app = FastAPI(title="V2X System - Optimized for Scale", version="2.0.0", lifespan=lifespan)
DATABASE_URL = os.getenv("DATABASE_URL", "postgresql+asyncpg://v2x:v2x123@postgres:5432/v2x_db")
REDIS_URL = os.getenv("REDIS_URL", "redis://redis:6379")
KAFKA_BOOTSTRAP_SERVERS = os.getenv("KAFKA_BOOTSTRAP_SERVERS", "kafka:9092")
VEHICLES_TOPIC = "vehicles"
engine = create_async_engine(DATABASE_URL, echo=False)
async_session = sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)
redis_client = None
kafka_producer = None
kafka_consumer = None
active_vehicles_cache = {}
cache_ttl = 30
websocket_connections: list[WebSocket] = []
class VehicleData(BaseModel):
    station_id: int
    latitude: float
    longitude: float
    altitude: float
    speed: float
    heading: float
    timestamp: int
class VehicleResponse(BaseModel):
    station_id: int
    latitude: float
    longitude: float
    altitude: float
    speed: float
    heading: float
    timestamp: int
    last_seen: datetime
class RoutePoint(BaseModel):
    latitude: float
    longitude: float
    timestamp: datetime
    speed: float
    heading: float
class RouteResponse(BaseModel):
    station_id: int
    route_points: List[RoutePoint]
    total_distance: float
    duration: float
app.mount("/static", StaticFiles(directory="static"), name="static")
templates = Jinja2Templates(directory="templates")
if FRONTEND_DIST.exists():
    assets_dir = FRONTEND_DIST / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=assets_dir), name="frontend-assets")
async def get_db():
    async with async_session() as session:
        try:
            yield session
        finally:
            await session.close()
async def get_redis():
    return redis_client
async def kafka_consumer_task():
    
    if not kafka_consumer:
        logger.error("❌ Kafka consumer is None, cannot start consumer task")
        return
    try:
        logger.info("📨 Kafka consumer started, waiting for messages...")
        logger.info(f"📨 Consumer subscribed to topic: {VEHICLES_TOPIC}")
        logger.info(f"📨 Consumer group: webapp_consumer")
        try:
            assignment = kafka_consumer.assignment()
            logger.info(f"📋 Consumer assignment: {assignment}")
        except Exception as e:
            logger.warning(f"⚠️ Could not get assignment: {e}")
        message_count = 0
        last_log_time = datetime.utcnow()
        logger.info("📨 Waiting for partition assignment...")
        max_wait = 10
        waited = 0
        while not kafka_consumer.assignment() and waited < max_wait:
            await asyncio.sleep(1)
            waited += 1
            logger.info(f"📨 Still waiting for assignment... ({waited}/{max_wait})")
        assignment = kafka_consumer.assignment()
        if assignment:
            logger.info(f"📋 Got partition assignment: {assignment}")
        else:
            logger.warning("⚠️ No partition assignment after waiting! Consumer may not receive messages.")
        logger.info("📨 Starting to read messages from Kafka...")
        logger.info("📨 Consumer is ready and waiting for messages...")
        while True:
            try:
                try:
                    msg_pack = await kafka_consumer.getmany(timeout_ms=2000, max_records=10)
                    if msg_pack:
                        logger.info(f"📦 Got message pack with {sum(len(msgs) for msgs in msg_pack.values())} messages from {len(msg_pack)} partitions")
                except Exception as get_error:
                    error_str = str(get_error).lower()
                    if "timeout" not in error_str:
                        logger.error(f"❌ Error getting messages: {get_error}")
                    await asyncio.sleep(1)
                    continue
                now = datetime.utcnow()
                if (now - last_log_time).total_seconds() >= 10:
                    assignment = kafka_consumer.assignment()
                    positions_info = []
                    if assignment:
                        for tp in assignment:
                            try:
                                pos = await kafka_consumer.position(tp)
                                positions_info.append(f"p{tp.partition}:{pos}")
                            except:
                                pass
                    logger.info(f"📨 Consumer is alive, waiting for messages... (received {message_count} so far, positions: {', '.join(positions_info[:5])})")
                    last_log_time = now
                if not msg_pack:
                    continue
                for topic_partition, messages in msg_pack.items():
                    for msg in messages:
                        try:
                            message_count += 1
                            logger.info(f"📨 Received message #{message_count} from Kafka (topic: {msg.topic}, partition: {msg.partition}, offset: {msg.offset})")
                            vehicle_data = msg.value
                            if vehicle_data is None:
                                logger.warning(f"⚠️ Message deserialization returned None, skipping message at offset {msg.offset}")
                                continue
                            logger.info(f"📨 Raw message value: {vehicle_data}, type: {type(vehicle_data)}")
                            if not isinstance(vehicle_data, dict):
                                logger.warning(f"⚠️ Message is not a dict: {type(vehicle_data)}, value: {vehicle_data[:200] if isinstance(vehicle_data, str) else vehicle_data}")
                                if isinstance(vehicle_data, str):
                                    try:
                                        vehicle_data = json.loads(vehicle_data)
                                        logger.info(f"✅ Successfully parsed JSON string to dict")
                                    except Exception as parse_error:
                                        logger.error(f"❌ Cannot parse message as JSON: {parse_error}, raw: {vehicle_data[:200]}")
                                        continue
                                else:
                                    logger.warning(f"⚠️ Message is not dict or string, skipping. Type: {type(vehicle_data)}")
                                    continue
                            station_id = vehicle_data.get('station_id')
                            if not station_id:
                                logger.warning(f"⚠️ Received message without station_id. Keys: {list(vehicle_data.keys()) if isinstance(vehicle_data, dict) else 'N/A'}, value: {str(vehicle_data)[:200]}")
                                continue
                            if 'timestamp' not in vehicle_data or not vehicle_data['timestamp']:
                                vehicle_data['timestamp'] = int(datetime.utcnow().timestamp())
                                logger.debug(f"⏰ Added timestamp to vehicle {station_id}: {vehicle_data['timestamp']}")
                            elif isinstance(vehicle_data['timestamp'], str):
                                try:
                                    vehicle_data['timestamp'] = int(vehicle_data['timestamp'])
                                except:
                                    vehicle_data['timestamp'] = int(datetime.utcnow().timestamp())
                            try:
                                await cache_vehicle(redis_client, vehicle_data)
                                logger.info(f"✅ Cached vehicle {station_id} from Kafka (timestamp: {vehicle_data['timestamp']}, lat: {vehicle_data.get('latitude')}, lon: {vehicle_data.get('longitude')})")
                            except Exception as cache_error:
                                logger.error(f"❌ Failed to cache vehicle {station_id}: {cache_error}", exc_info=True)
                            if websocket_connections:
                                try:
                                    cached_vehicles = await get_cached_vehicles(redis_client)
                                    message = {
                                        "type": "vehicles",
                                        "vehicles": cached_vehicles,
                                        "timestamp": int(datetime.utcnow().timestamp())
                                    }
                                    disconnected = []
                                    for ws in websocket_connections:
                                        try:
                                            await ws.send_json(message)
                                        except Exception as ws_error:
                                            logger.warning(f"⚠️ Error sending to WebSocket client: {ws_error}")
                                            disconnected.append(ws)
                                    for ws in disconnected:
                                        if ws in websocket_connections:
                                            websocket_connections.remove(ws)
                                    if websocket_connections:
                                        logger.debug(f"📡 Sent vehicle data to {len(websocket_connections)} WebSocket clients")
                                except Exception as ws_send_error:
                                    logger.error(f"❌ Error sending to WebSocket clients: {ws_send_error}")
                            asyncio.create_task(save_vehicle_to_db_async(vehicle_data))
                        except Exception as e:
                            logger.error(f"❌ Error processing Kafka message: {e}", exc_info=True)
            except Exception as e:
                error_str = str(e).lower()
                if "timeout" in error_str:
                    continue
                logger.error(f"❌ Kafka consumer error: {e}", exc_info=True)
                await asyncio.sleep(1)
    except asyncio.CancelledError:
        logger.info("📨 Kafka consumer task cancelled")
        raise
    except Exception as e:
        logger.error(f"❌ Kafka consumer fatal error: {e}", exc_info=True)
        await asyncio.sleep(5)
        try:
            asyncio.create_task(kafka_consumer_task())
        except Exception as restart_error:
            logger.error(f"❌ Failed to restart consumer task: {restart_error}")
async def save_vehicle_to_db_async(vehicle_data: dict):
    
    try:
        async with async_session() as db:
            vehicle = Vehicle(
                station_id=vehicle_data['station_id'],
                latitude=vehicle_data['latitude'],
                longitude=vehicle_data['longitude'],
                altitude=vehicle_data['altitude'],
                speed=vehicle_data['speed'],
                heading=vehicle_data['heading'],
                timestamp=datetime.fromtimestamp(vehicle_data['timestamp'])
            )
            db.add(vehicle)
            await db.commit()
    except Exception as e:
        logger.error(f"Error saving vehicle to DB: {e}")
async def get_cached_vehicles(redis_client, station_ids: List[int] = None):
    
    try:
        if not redis_client:
            logger.warning("⚠️ Redis client not available")
            return []
        now = int(datetime.utcnow().timestamp())
        max_age = 300
        if station_ids:
            keys = [f"vehicle:{sid}" for sid in station_ids]
            cached_data = await redis_client.mget(keys)
            vehicles = []
            for data in cached_data:
                if data:
                    try:
                        vehicle = json.loads(data)
                        vehicle_timestamp = vehicle.get('timestamp', 0)
                        if isinstance(vehicle_timestamp, str):
                            try:
                                vehicle_timestamp = int(vehicle_timestamp)
                            except:
                                vehicle_timestamp = 0
                        age = now - vehicle_timestamp
                        if age < max_age:
                            vehicles.append(vehicle)
                        else:
                            logger.debug(f"⏰ Vehicle {vehicle.get('station_id')} expired (age: {age}s)")
                    except Exception as e:
                        logger.error(f"❌ Error parsing vehicle data: {e}")
            return vehicles
        else:
            pattern = "vehicle:*"
            keys = []
            async for key in redis_client.scan_iter(match=pattern, count=200):
                keys.append(key.decode() if isinstance(key, bytes) else key)
            logger.debug(f"🔍 Found {len(keys)} vehicle keys in Redis")
            if keys:
                cached_data = await redis_client.mget(keys)
                vehicles = []
                for idx, data in enumerate(cached_data):
                    if data:
                        try:
                            vehicle = json.loads(data)
                            vehicle_timestamp = vehicle.get('timestamp', 0)
                            if isinstance(vehicle_timestamp, str):
                                try:
                                    vehicle_timestamp = int(vehicle_timestamp)
                                except:
                                    vehicle_timestamp = 0
                            if vehicle_timestamp > 1e10:
                                vehicle_timestamp = vehicle_timestamp // 1000
                                logger.debug(f"⏰ Converted timestamp from ms to seconds for vehicle {vehicle.get('station_id')}")
                            age = now - vehicle_timestamp
                            logger.debug(f"🔍 Vehicle {vehicle.get('station_id')}: timestamp={vehicle_timestamp}, now={now}, age={age}s, max_age={max_age}s")
                            if age < max_age:
                                vehicles.append(vehicle)
                            else:
                                logger.warning(f"⏰ Vehicle {vehicle.get('station_id')} expired (age: {age}s, max: {max_age}s)")
                        except Exception as e:
                            logger.error(f"❌ Error parsing vehicle data from key {keys[idx]}: {e}, data: {data[:200] if data else 'None'}")
                logger.info(f"✅ Retrieved {len(vehicles)} active vehicles from cache (total keys: {len(keys)}, filtered: {len(keys) - len(vehicles)})")
                return vehicles
        return []
    except Exception as e:
        logger.error(f"❌ Redis cache error: {e}", exc_info=True)
        return []
async def cache_vehicle(redis_client, vehicle_data: dict):
    
    try:
        if not redis_client:
            logger.warning("⚠️ Redis client not available for caching")
            return
        station_id = vehicle_data.get('station_id')
        if not station_id:
            logger.warning(f"⚠️ Cannot cache vehicle without station_id: {vehicle_data}")
            return
        key = f"vehicle:{station_id}"
        if 'timestamp' not in vehicle_data or not vehicle_data['timestamp']:
            vehicle_data['timestamp'] = int(datetime.utcnow().timestamp())
        elif isinstance(vehicle_data['timestamp'], str):
            try:
                vehicle_data['timestamp'] = int(vehicle_data['timestamp'])
            except:
                vehicle_data['timestamp'] = int(datetime.utcnow().timestamp())
        vehicle_data['last_seen'] = vehicle_data.get('timestamp', int(datetime.utcnow().timestamp()))
        await redis_client.setex(key, cache_ttl, json.dumps(vehicle_data))
        logger.debug(f"💾 Cached vehicle {station_id} to Redis (key: {key})")
    except Exception as e:
        logger.error(f"❌ Redis cache error: {e}", exc_info=True)
async def purge_vehicle_cache(redis_client):
    
    if not redis_client:
        return
    try:
        cursor = b"0"
        pattern = "vehicle:*"
        while True:
            cursor, keys = await redis_client.scan(cursor=cursor, match=pattern, count=200)
            if keys:
                await redis_client.delete(*keys)
            if cursor in (0, b"0"):
                break
        logger.info("🧹 Vehicle cache cleared on startup")
    except Exception as e:
        logger.warning(f"Не удалось очистить кеш транспортных средств: {e}")
@app.post("/api/vehicles", response_model=Dict[str, Any])
async def update_vehicle(
    vehicle_data: VehicleData,
    background_tasks: BackgroundTasks,
    redis: aioredis.Redis = Depends(get_redis)
):
    
    try:
        vehicle_dict = vehicle_data.dict()
        vehicle_dict['timestamp'] = int(datetime.utcnow().timestamp())
        if kafka_producer:
            await kafka_producer.send(VEHICLES_TOPIC, vehicle_dict)
        background_tasks.add_task(cache_vehicle, redis, vehicle_dict)
        return {
            "status": "success",
            "message": f"Vehicle {vehicle_data.station_id} queued for processing",
            "kafka": True
        }
    except Exception as e:
        logger.error(f"Error updating vehicle {vehicle_data.station_id}: {e}")
        raise HTTPException(status_code=500, detail="Internal server error")
@app.get("/api/vehicles", response_model=Dict[str, Any])
async def get_vehicles(
    limit: int = 1000,
    offset: int = 0,
    redis: aioredis.Redis = Depends(get_redis)
):
    
    try:
        logger.debug(f"📥 GET /api/vehicles called (limit={limit}, offset={offset})")
        cached_vehicles = await get_cached_vehicles(redis)
        logger.info(f"📊 Retrieved {len(cached_vehicles)} vehicles from cache")
        if cached_vehicles:
            total = len(cached_vehicles)
            vehicles = cached_vehicles[offset:offset + limit]
            return {
                "vehicles": vehicles,
                "count": len(vehicles),
                "total": total,
                "offset": offset,
                "limit": limit,
                "cached": True
            }
        else:
            logger.warning("⚠️ No vehicles found in cache")
            return {
                "vehicles": [],
                "count": 0,
                "total": 0,
                "offset": offset,
                "limit": limit,
                "cached": False
            }
    except Exception as e:
        logger.error(f"❌ Error getting vehicles: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="Internal server error")
@app.get("/api/vehicles/{station_id}", response_model=VehicleResponse)
async def get_vehicle(
    station_id: int,
    redis: aioredis.Redis = Depends(get_redis)
):
    
    try:
        cached_vehicles = await get_cached_vehicles(redis, [station_id])
        if cached_vehicles:
            return cached_vehicles[0]
        else:
            raise HTTPException(status_code=404, detail="Vehicle not found")
    except Exception as e:
        logger.error(f"Error getting vehicle {station_id}: {e}")
        raise HTTPException(status_code=500, detail="Internal server error")
@app.get("/api/vehicles/{station_id}/route", response_model=RouteResponse)
async def get_vehicle_route(
    station_id: int,
    start_time: Optional[datetime] = None,
    end_time: Optional[datetime] = None,
    db: AsyncSession = Depends(get_db)
):
    
    try:
        if not start_time:
            start_time = datetime.utcnow() - timedelta(hours=1)
        if not end_time:
            end_time = datetime.utcnow()
        query = select(Vehicle).where(
            and_(
                Vehicle.station_id == station_id,
                Vehicle.timestamp >= start_time,
                Vehicle.timestamp <= end_time
            )
        ).order_by(Vehicle.timestamp)
        result = await db.execute(query)
        vehicles = result.scalars().all()
        if not vehicles:
            raise HTTPException(status_code=404, detail="Route not found")
        route_points = []
        total_distance = 0.0
        for i, vehicle in enumerate(vehicles):
            route_points.append(RoutePoint(
                latitude=vehicle.latitude,
                longitude=vehicle.longitude,
                timestamp=vehicle.timestamp,
                speed=vehicle.speed,
                heading=vehicle.heading
            ))
            if i > 0:
                prev_vehicle = vehicles[i-1]
                distance = calculate_distance(
                    prev_vehicle.latitude, prev_vehicle.longitude,
                    vehicle.latitude, vehicle.longitude
                )
                total_distance += distance
        duration = (vehicles[-1].timestamp - vehicles[0].timestamp).total_seconds()
        return RouteResponse(
            station_id=station_id,
            route_points=route_points,
            total_distance=total_distance,
            duration=duration
        )
    except Exception as e:
        logger.error(f"Error getting route for vehicle {station_id}: {e}")
        raise HTTPException(status_code=500, detail="Internal server error")
@app.get("/api/stats", response_model=Dict[str, Any])
async def get_system_stats(redis: aioredis.Redis = Depends(get_redis)):
    
    try:
        cached_vehicles = await get_cached_vehicles(redis)
        if not cached_vehicles:
            return {
                "total_vehicles": 0,
                "active_vehicles": 0,
                "avg_speed": 0.0,
                "system_status": "no_data"
            }
        active_vehicles = len(cached_vehicles)
        avg_speed = sum(v['speed'] for v in cached_vehicles) / active_vehicles if active_vehicles > 0 else 0
        return {
            "total_vehicles": active_vehicles,
            "active_vehicles": active_vehicles,
            "avg_speed": round(avg_speed, 2),
            "system_status": "operational",
            "cache_hit": True
        }
    except Exception as e:
        logger.error(f"Error getting stats: {e}")
        raise HTTPException(status_code=500, detail="Internal server error")
async def save_vehicle_to_db(db: AsyncSession, vehicle_data: VehicleData):
    
    try:
        vehicle = Vehicle(
            station_id=vehicle_data.station_id,
            latitude=vehicle_data.latitude,
            longitude=vehicle_data.longitude,
            altitude=vehicle_data.altitude,
            speed=vehicle_data.speed,
            heading=vehicle_data.heading,
            timestamp=datetime.fromtimestamp(vehicle_data.timestamp)
        )
        db.add(vehicle)
        await db.commit()
        await update_vehicle_stats(db, vehicle_data)
    except Exception as e:
        logger.error(f"Error saving vehicle to DB: {e}")
        await db.rollback()
async def update_vehicle_stats(db: AsyncSession, vehicle_data: VehicleData):
    
    try:
        result = await db.execute(
            select(VehicleStats).where(VehicleStats.station_id == vehicle_data.station_id)
        )
        stats = result.scalar_one_or_none()
        if not stats:
            stats = VehicleStats(
                station_id=vehicle_data.station_id,
                last_seen=datetime.fromtimestamp(vehicle_data.timestamp),
                is_active='active'
            )
            db.add(stats)
        else:
            stats.last_seen = datetime.fromtimestamp(vehicle_data.timestamp)
            stats.is_active = 'active'
            if vehicle_data.speed > stats.max_speed:
                stats.max_speed = vehicle_data.speed
        await db.commit()
    except Exception as e:
        logger.error(f"Error updating vehicle stats: {e}")
def calculate_distance(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    
    import math
    lat_diff = lat2 - lat1
    lon_diff = lon2 - lon1
    distance = math.sqrt(lat_diff**2 + lon_diff**2) * 111000
    return distance
@app.get("/", response_class=HTMLResponse)
async def read_root():
    index_file = FRONTEND_DIST / "index.html"
    if index_file.exists():
        return FileResponse(index_file)
    return templates.TemplateResponse("index.html", {"request": {}})
@app.get("/api/health")
async def health_check():
    return {"status": "healthy", "timestamp": datetime.utcnow()}
@app.websocket("/ws/vehicles")
async def websocket_vehicles(websocket: WebSocket):
    
    await websocket.accept()
    websocket_connections.append(websocket)
    logger.info(f"📡 WebSocket client connected. Total connections: {len(websocket_connections)}")
    try:
        try:
            cached_vehicles = await get_cached_vehicles(redis_client)
            initial_message = {
                "type": "vehicles",
                "vehicles": cached_vehicles,
                "timestamp": int(datetime.utcnow().timestamp())
            }
            await websocket.send_json(initial_message)
            logger.info(f"📡 Sent initial data to WebSocket client ({len(cached_vehicles)} vehicles)")
        except Exception as init_error:
            logger.error(f"❌ Error sending initial data: {init_error}")
        while True:
            try:
                data = await websocket.receive_text()
                logger.debug(f"📡 Received message from WebSocket client: {data}")
            except WebSocketDisconnect:
                break
            except Exception as e:
                logger.error(f"❌ WebSocket error: {e}")
                break
    except Exception as e:
        logger.error(f"❌ WebSocket connection error: {e}")
    finally:
        if websocket in websocket_connections:
            websocket_connections.remove(websocket)
        logger.info(f"📡 WebSocket client disconnected. Total connections: {len(websocket_connections)}")
@app.get("/api/debug/kafka")
async def debug_kafka():
    
    try:
        result = {
            "kafka_producer": kafka_producer is not None,
            "kafka_consumer": kafka_consumer is not None,
            "topic": VEHICLES_TOPIC,
            "bootstrap_servers": KAFKA_BOOTSTRAP_SERVERS
        }
        if kafka_consumer:
            try:
                subscription = kafka_consumer.subscription()
                result["consumer_subscription"] = list(subscription) if subscription else []
            except Exception as e:
                result["consumer_subscription_error"] = str(e)
        if redis_client:
            try:
                pattern = "vehicle:*"
                keys = []
                async for key in redis_client.scan_iter(match=pattern, count=100):
                    keys.append(key.decode() if isinstance(key, bytes) else key)
                result["redis_keys_count"] = len(keys)
                result["redis_keys_sample"] = keys[:10] if keys else []
            except Exception as e:
                result["redis_error"] = str(e)
        else:
            result["redis_client"] = False
        return result
    except Exception as e:
        logger.error(f"❌ Debug Kafka error: {e}", exc_info=True)
        return {"error": str(e)}
@app.get("/api/debug/consumer")
async def debug_consumer():
    
    try:
        result = {
            "consumer_exists": kafka_consumer is not None,
            "topic": VEHICLES_TOPIC,
            "bootstrap_servers": KAFKA_BOOTSTRAP_SERVERS
        }
        if kafka_consumer:
            try:
                subscription = kafka_consumer.subscription()
                result["subscription"] = list(subscription) if subscription else []
            except Exception as e:
                result["subscription_error"] = str(e)
            try:
                assignment = kafka_consumer.assignment()
                result["assignment"] = [str(p) for p in assignment] if assignment else []
            except Exception as e:
                result["assignment_error"] = str(e)
            try:
                positions = {}
                if assignment:
                    for tp in assignment:
                        try:
                            position = await kafka_consumer.position(tp)
                            positions[str(tp)] = position
                        except Exception as e:
                            positions[str(tp)] = f"error: {e}"
                result["positions"] = positions
            except Exception as e:
                result["positions_error"] = str(e)
        return result
    except Exception as e:
        logger.error(f"❌ Debug consumer error: {e}", exc_info=True)
        return {"error": str(e)}
@app.get("/api/debug/kafka-topic")
async def debug_kafka_topic():
    
    try:
        result = {
            "topic": VEHICLES_TOPIC,
            "bootstrap_servers": KAFKA_BOOTSTRAP_SERVERS,
            "consumer_exists": kafka_consumer is not None
        }
        if not kafka_consumer:
            result["error"] = "Kafka consumer not initialized"
            return result
        try:
            assignment = kafka_consumer.assignment()
            result["assignment"] = [str(p) for p in assignment] if assignment else []
            positions = {}
            end_offsets = {}
            if assignment:
                for tp in assignment:
                    try:
                        pos = await kafka_consumer.position(tp)
                        positions[str(tp)] = pos
                        end_pos = await kafka_consumer.end_offsets([tp])
                        if tp in end_pos:
                            end_offsets[str(tp)] = end_pos[tp]
                    except Exception as e:
                        positions[str(tp)] = f"error: {e}"
            result["positions"] = positions
            result["end_offsets"] = end_offsets
            unread = {}
            for tp_str in positions:
                if tp_str in end_offsets:
                    pos = positions[tp_str]
                    end = end_offsets[tp_str]
                    if isinstance(pos, int) and isinstance(end, int):
                        unread[tp_str] = max(0, end - pos)
            result["unread_messages"] = unread
            result["total_unread"] = sum(unread.values()) if isinstance(unread, dict) else 0
        except Exception as e:
            result["error"] = str(e)
            result["error_type"] = type(e).__name__
        return result
    except Exception as e:
        logger.error(f"❌ Debug Kafka topic error: {e}", exc_info=True)
        return {"error": str(e)}
@app.get("/api/debug/full")
async def debug_full(redis: aioredis.Redis = Depends(get_redis)):
    
    try:
        result = {
            "timestamp": datetime.utcnow().isoformat(),
            "kafka": {},
            "redis": {},
            "consumer": {}
        }
        result["kafka"] = {
            "producer_exists": kafka_producer is not None,
            "consumer_exists": kafka_consumer is not None,
            "topic": VEHICLES_TOPIC,
            "bootstrap_servers": KAFKA_BOOTSTRAP_SERVERS
        }
        if kafka_consumer:
            try:
                subscription = kafka_consumer.subscription()
                result["kafka"]["consumer_subscription"] = list(subscription) if subscription else []
            except Exception as e:
                result["kafka"]["subscription_error"] = str(e)
            try:
                assignment = kafka_consumer.assignment()
                result["consumer"]["assignment"] = [str(p) for p in assignment] if assignment else []
                result["consumer"]["has_assignment"] = len(assignment) > 0 if assignment else False
            except Exception as e:
                result["consumer"]["assignment_error"] = str(e)
        if redis_client:
            try:
                pattern = "vehicle:*"
                keys = []
                async for key in redis_client.scan_iter(match=pattern, count=100):
                    keys.append(key.decode() if isinstance(key, bytes) else key)
                result["redis"]["keys_count"] = len(keys)
                result["redis"]["keys_sample"] = keys[:10] if keys else []
                if keys:
                    sample_key = keys[0]
                    sample_data = await redis_client.get(sample_key)
                    if sample_data:
                        try:
                            result["redis"]["sample_data"] = json.loads(sample_data.decode() if isinstance(sample_data, bytes) else sample_data)
                        except:
                            result["redis"]["sample_data_raw"] = str(sample_data)[:200]
            except Exception as e:
                result["redis"]["error"] = str(e)
        else:
            result["redis"]["client_exists"] = False
        try:
            cached_vehicles = await get_cached_vehicles(redis)
            result["api"] = {
                "cached_vehicles_count": len(cached_vehicles),
                "sample_vehicle": cached_vehicles[0] if cached_vehicles else None
            }
        except Exception as e:
            result["api"] = {"error": str(e)}
        return result
    except Exception as e:
        logger.error(f"❌ Debug full error: {e}", exc_info=True)
        return {"error": str(e)}
@app.get("/api/debug/redis")
async def debug_redis(redis: aioredis.Redis = Depends(get_redis)):
    
    try:
        if not redis:
            return {"error": "Redis client not available"}
        now = int(datetime.utcnow().timestamp())
        pattern = "vehicle:*"
        keys = []
        async for key in redis.scan_iter(match=pattern, count=100):
            keys.append(key.decode() if isinstance(key, bytes) else key)
        vehicles_raw = []
        if keys:
            cached_data = await redis.mget(keys)
            for idx, data in enumerate(cached_data):
                if data:
                    try:
                        vehicle = json.loads(data)
                        vehicle_timestamp = vehicle.get('timestamp', 0)
                        if isinstance(vehicle_timestamp, str):
                            try:
                                vehicle_timestamp = int(vehicle_timestamp)
                            except:
                                vehicle_timestamp = 0
                        if vehicle_timestamp > 1e10:
                            vehicle_timestamp = vehicle_timestamp // 1000
                        age = now - vehicle_timestamp
                        vehicles_raw.append({
                            "key": keys[idx],
                            "station_id": vehicle.get('station_id'),
                            "timestamp": vehicle_timestamp,
                            "timestamp_original": vehicle.get('timestamp'),
                            "age_seconds": age,
                            "now": now,
                            "is_valid": age < 300,
                            "data": vehicle
                        })
                    except Exception as e:
                        vehicles_raw.append({
                            "key": keys[idx],
                            "error": str(e),
                            "raw_data": data.decode()[:200] if isinstance(data, bytes) else str(data)[:200]
                        })
        return {
            "now": now,
            "max_age_seconds": 300,
            "total_keys": len(keys),
            "vehicles": vehicles_raw
        }
    except Exception as e:
        logger.error(f"❌ Debug Redis error: {e}", exc_info=True)
        return {"error": str(e)}
if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=5000)