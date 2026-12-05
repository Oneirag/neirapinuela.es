FROM python:3.12-slim

ARG APP_VERSION=4.0.1

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    FLASK_ENV=production \
    FLASK_HOST=0.0.0.0 \
    FLASK_PORT=8000 \
    PYTHONPATH=/app/src

WORKDIR /app

RUN groupadd --system --gid 10001 app \
    && useradd --uid 10001 --gid app --home-dir /app --no-create-home --shell /usr/sbin/nologin app

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY pyproject.toml README.md ./
COPY src/ ./src/
RUN mkdir -p /app/src/neirapinuela/instance \
    && chown app:app /app/src/neirapinuela/instance

WORKDIR /app/src
USER app

EXPOSE 8000
LABEL org.opencontainers.image.title="neirapinuela.es" \
      org.opencontainers.image.version="${APP_VERSION}"

CMD ["gunicorn", "-c", "gunicorn_prod.py", "--bind", "0.0.0.0:8000", "--workers", "2", "neirapinuela.wsgi:application"]
