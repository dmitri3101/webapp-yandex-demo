from sqlalchemy import Column, Integer, Float, DateTime, String, Index, BigInteger
from sqlalchemy.ext.declarative import declarative_base
from sqlalchemy.dialects.postgresql import JSONB
from datetime import datetime
import uuid
Base = declarative_base()
class Vehicle(Base):
    __tablename__ = "vehicles"
    id = Column(BigInteger, primary_key=True, autoincrement=True)
    station_id = Column(Integer, nullable=False, index=True)
    latitude = Column(Float, nullable=False)
    longitude = Column(Float, nullable=False)
    altitude = Column(Float, nullable=False)
    speed = Column(Float, nullable=False)
    heading = Column(Float, nullable=False)
    timestamp = Column(DateTime, nullable=False, index=True)
    created_at = Column(DateTime, default=datetime.utcnow)
    generation_delta_time = Column(Integer, nullable=True)
    station_type = Column(Integer, nullable=True)
    drive_direction = Column(Integer, nullable=True)
    longitudinal_acceleration = Column(Float, nullable=True)
    vehicle_length = Column(Float, nullable=True)
    vehicle_width = Column(Float, nullable=True)
    curvature = Column(Float, nullable=True)
    yaw_rate = Column(Float, nullable=True)
    position_confidence_semi_major = Column(Integer, nullable=True)
    position_confidence_semi_minor = Column(Integer, nullable=True)
    position_confidence_orientation = Column(Integer, nullable=True)
    __table_args__ = (
        Index('idx_vehicles_station_timestamp', 'station_id', 'timestamp'),
        Index('idx_vehicles_location', 'latitude', 'longitude'),
        Index('idx_vehicles_timestamp', 'timestamp'),
    )
class VehicleRoute(Base):
    __tablename__ = "vehicle_routes"
    id = Column(BigInteger, primary_key=True, autoincrement=True)
    station_id = Column(Integer, nullable=False, index=True)
    route_data = Column(JSONB, nullable=False)
    start_time = Column(DateTime, nullable=False, index=True)
    end_time = Column(DateTime, nullable=True, index=True)
    total_distance = Column(Float, nullable=False, default=0.0)
    created_at = Column(DateTime, default=datetime.utcnow)
    __table_args__ = (
        Index('idx_routes_station_start', 'station_id', 'start_time'),
        Index('idx_routes_active', 'station_id', 'end_time'),
    )
class VehicleStats(Base):
    __tablename__ = "vehicle_stats"
    id = Column(BigInteger, primary_key=True, autoincrement=True)
    station_id = Column(Integer, nullable=False, unique=True, index=True)
    total_distance = Column(Float, nullable=False, default=0.0)
    total_time = Column(Float, nullable=False, default=0.0)
    max_speed = Column(Float, nullable=False, default=0.0)
    avg_speed = Column(Float, nullable=False, default=0.0)
    last_seen = Column(DateTime, nullable=False, index=True)
    is_active = Column(String(10), nullable=False, default='active', index=True)
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)