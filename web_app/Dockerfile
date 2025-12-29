FROM public.ecr.aws/docker/library/node:20 AS frontend-build
WORKDIR /app/frontend

COPY frontend/package.json .
RUN npm install

COPY frontend .
RUN npm run build

FROM public.ecr.aws/docker/library/python:3.11

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    gcc \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY . .
COPY --from=frontend-build /app/frontend/dist ./frontend/dist

EXPOSE 5000

CMD ["python", "app_optimized.py"]
